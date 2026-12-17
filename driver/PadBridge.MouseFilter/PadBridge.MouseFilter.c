/*--         
Copyright (c) 2008  Microsoft Corporation

Module Name:

    PadBridge.MouseFilter.c

Abstract:

Environment:

    Kernel mode only- Framework Version 

Notes:


--*/

#include "PadBridge.MouseFilter.h"

#ifdef ALLOC_PRAGMA
#pragma alloc_text (INIT, DriverEntry)
#pragma alloc_text (PAGE, MouFilter_EvtDeviceAdd)
#pragma alloc_text (PAGE, MouFilter_EvtIoInternalDeviceControl)
#endif

#pragma warning(push)
#pragma warning(disable:4055) // type case from PVOID to PSERVICE_CALLBACK_ROUTINE
#pragma warning(disable:4152) // function/data pointer conversion in expression

volatile LONG g_PadBridgeMode = PADBRIDGE_MODE_PASSTHROUGH;
volatile LONG64 g_PadBridgeLastHeartbeatTicks;
volatile LONG g_PadBridgeConnected;
volatile LONG g_PadBridgePacketTotal;
volatile LONG g_PadBridgePacketDropped;
volatile LONG g_PadBridgeAutoPassthrough;
volatile LONG g_PadBridgeCallbackTotal;
PDEVICE_EXTENSION g_PadBridgeDeviceExtension = NULL;

NTSTATUS
DriverEntry (
    IN  PDRIVER_OBJECT  DriverObject,
    IN  PUNICODE_STRING RegistryPath
    )
/*++
Routine Description:

     Installable driver initialization entry point.
    This entry point is called directly by the I/O system.

--*/
{
    WDF_DRIVER_CONFIG config;
    WDFDRIVER driver;
    WDFDEVICE controlDevice;
    PWDFDEVICE_INIT controlInit;
    WDF_OBJECT_ATTRIBUTES controlAttributes;
    WDF_IO_QUEUE_CONFIG controlQueueConfig;
    WDF_OBJECT_ATTRIBUTES timerAttributes;
    WDF_TIMER_CONFIG timerConfig;
    PPADBRIDGE_CONTROL_CONTEXT controlContext;
    UNICODE_STRING controlName = RTL_CONSTANT_STRING(PADBRIDGE_DEVICE_NAME);
    UNICODE_STRING dosName = RTL_CONSTANT_STRING(PADBRIDGE_DOS_NAME);
    UNICODE_STRING controlSddl = RTL_CONSTANT_STRING(L"D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GRGW;;;BU)");
    NTSTATUS status;

    DebugPrint(("Mouse Filter Driver Sample - Driver Framework Edition.\n"));
    DebugPrint(("Built %s %s\n", __DATE__, __TIME__));
    InterlockedExchange(&g_PadBridgeMode, PADBRIDGE_MODE_PASSTHROUGH);
    InterlockedExchange64(&g_PadBridgeLastHeartbeatTicks, (LONG64)KeQueryInterruptTime());
    InterlockedExchange(&g_PadBridgeConnected, 0);
    InterlockedExchange(&g_PadBridgePacketTotal, 0);
    InterlockedExchange(&g_PadBridgePacketDropped, 0);
    InterlockedExchange(&g_PadBridgeAutoPassthrough, 0);
    InterlockedExchange(&g_PadBridgeCallbackTotal, 0);
    
    // Initialize driver config to control the attributes that
    // are global to the driver. Note that framework by default
    // provides a driver unload routine. If you create any resources
    // in the DriverEntry and want to be cleaned in driver unload,
    // you can override that by manually setting the EvtDriverUnload in the
    // config structure. In general xxx_CONFIG_INIT macros are provided to
    // initialize most commonly used members.

    WDF_DRIVER_CONFIG_INIT(
        &config,
        MouFilter_EvtDeviceAdd
    );
    config.EvtDriverUnload = PadBridge_EvtDriverUnload;

    //
    // Create a framework driver object to represent our driver.
    //
    status = WdfDriverCreate(DriverObject,
                            RegistryPath,
                            WDF_NO_OBJECT_ATTRIBUTES,
                            &config,
                            &driver);
    if (!NT_SUCCESS(status)) {
        DebugPrint( ("WdfDriverCreate failed with status 0x%x\n", status));
    }

    if (!NT_SUCCESS(status)) {
        return status;
    }

    controlInit = WdfControlDeviceInitAllocate(driver, &controlSddl);
    if (controlInit == NULL) {
        return STATUS_INSUFFICIENT_RESOURCES;
    }

    WdfDeviceInitSetDeviceType(controlInit, FILE_DEVICE_MOUSE);
    WdfDeviceInitSetCharacteristics(controlInit, FILE_DEVICE_SECURE_OPEN, FALSE);
    WdfDeviceInitSetIoType(controlInit, WdfDeviceIoBuffered);
    WdfDeviceInitSetExclusive(controlInit, FALSE);
    status = WdfDeviceInitAssignName(controlInit, &controlName);
    if (!NT_SUCCESS(status)) {
        WdfDeviceInitFree(controlInit);
        return status;
    }
    WDF_OBJECT_ATTRIBUTES_INIT_CONTEXT_TYPE(&controlAttributes, PADBRIDGE_CONTROL_CONTEXT);
    status = WdfDeviceCreate(&controlInit, &controlAttributes, &controlDevice);
    if (!NT_SUCCESS(status)) {
        WdfDeviceInitFree(controlInit);
        return status;
    }

    status = WdfDeviceCreateSymbolicLink(controlDevice, &dosName);
    if (!NT_SUCCESS(status)) {
        WdfObjectDelete(controlDevice);
        return status;
    }

    WDF_IO_QUEUE_CONFIG_INIT_DEFAULT_QUEUE(&controlQueueConfig, WdfIoQueueDispatchParallel);
    controlQueueConfig.EvtIoDeviceControl = PadBridge_EvtIoDeviceControl;
    status = WdfIoQueueCreate(controlDevice, &controlQueueConfig, WDF_NO_OBJECT_ATTRIBUTES, WDF_NO_HANDLE);
    if (!NT_SUCCESS(status)) {
        WdfObjectDelete(controlDevice);
        return status;
    }

    WDF_TIMER_CONFIG_INIT_PERIODIC(&timerConfig, PadBridge_EvtHeartbeatTimer, 100);
    WDF_OBJECT_ATTRIBUTES_INIT(&timerAttributes);
    timerAttributes.ParentObject = controlDevice;
    controlContext = PadBridgeGetControlContext(controlDevice);
    status = WdfTimerCreate(&timerConfig, &timerAttributes, &controlContext->HeartbeatTimer);
    if (!NT_SUCCESS(status)) {
        WdfObjectDelete(controlDevice);
        return status;
    }

    WdfControlFinishInitializing(controlDevice);
    WdfTimerStart(controlContext->HeartbeatTimer, WDF_REL_TIMEOUT_IN_MS(100));
    return STATUS_SUCCESS;
}

VOID
PadBridge_EvtDriverUnload(
    _In_ WDFDRIVER Driver
    )
{
    UNREFERENCED_PARAMETER(Driver);
    InterlockedExchange(&g_PadBridgeMode, PADBRIDGE_MODE_PASSTHROUGH);
    InterlockedExchange64(&g_PadBridgeLastHeartbeatTicks, 0);
}

VOID
PadBridge_EvtHeartbeatTimer(
    _In_ WDFTIMER Timer
    )
{
    ULONGLONG now = KeQueryInterruptTime();
    LONG64 last = InterlockedCompareExchange64(&g_PadBridgeLastHeartbeatTicks, 0, 0);
    UNREFERENCED_PARAMETER(Timer);

    if ((now - (ULONGLONG)last) > ((ULONGLONG)PADBRIDGE_HEARTBEAT_TIMEOUT_MS * 10000ULL)) {
        if (InterlockedExchange(&g_PadBridgeMode, PADBRIDGE_MODE_PASSTHROUGH) != PADBRIDGE_MODE_PASSTHROUGH) {
            InterlockedExchange(&g_PadBridgeAutoPassthrough, 1);
        }
    }
}

VOID
PadBridge_EvtIoDeviceControl(
    _In_ WDFQUEUE Queue,
    _In_ WDFREQUEST Request,
    _In_ size_t OutputBufferLength,
    _In_ size_t InputBufferLength,
    _In_ ULONG IoControlCode
    )
{
    NTSTATUS status = STATUS_INVALID_DEVICE_REQUEST;
    ULONG_PTR information = 0;
    PVOID buffer = NULL;
    PADBRIDGE_STATUS* result;
    PADBRIDGE_PACKET_BATCH* batch;
    KIRQL oldIrql;
    PADBRIDGE_MODE_REQUEST* modeRequest;
    size_t length = 0;
    UNREFERENCED_PARAMETER(Queue);
    UNREFERENCED_PARAMETER(OutputBufferLength);
    UNREFERENCED_PARAMETER(InputBufferLength);

    switch (IoControlCode) {
    case PADBRIDGE_IOCTL_SET_MODE:
        status = WdfRequestRetrieveInputBuffer(Request, sizeof(PADBRIDGE_MODE_REQUEST), &buffer, &length);
        if (NT_SUCCESS(status)) {
            modeRequest = (PADBRIDGE_MODE_REQUEST*)buffer;
            if (modeRequest->Version != PADBRIDGE_PROTOCOL_VERSION ||
                (modeRequest->Mode != PADBRIDGE_MODE_PASSTHROUGH &&
                 modeRequest->Mode != PADBRIDGE_MODE_CAPTURE &&
                 modeRequest->Mode != PADBRIDGE_MODE_CAPTURE_MOTION)) {
                status = STATUS_INVALID_PARAMETER;
            } else {
                InterlockedExchange(&g_PadBridgeMode, (LONG)modeRequest->Mode);
                InterlockedExchange64(&g_PadBridgeLastHeartbeatTicks, (LONG64)KeQueryInterruptTime());
                InterlockedExchange(&g_PadBridgeAutoPassthrough, 0);
            }
        }
        break;

    case PADBRIDGE_IOCTL_GET_PACKETS:
        status = WdfRequestRetrieveOutputBuffer(Request, sizeof(ULONG), &buffer, &length);
        if (NT_SUCCESS(status)) {
            ULONG count = 0;
            ULONG available = (ULONG)((length - sizeof(ULONG)) / sizeof(PADBRIDGE_MOUSE_PACKET));
            if (available > PADBRIDGE_PACKET_BATCH_CAPACITY) {
                available = PADBRIDGE_PACKET_BATCH_CAPACITY;
            }
            batch = (PADBRIDGE_PACKET_BATCH*)buffer;
            if (g_PadBridgeDeviceExtension == NULL) {
                status = STATUS_DEVICE_NOT_READY;
                break;
            }
            KeAcquireSpinLock(&g_PadBridgeDeviceExtension->StateLock, &oldIrql);
            while (count < available && g_PadBridgeDeviceExtension->PacketCount != 0) {
                PDEVICE_EXTENSION devExt = g_PadBridgeDeviceExtension;
                batch->Packets[count++] = devExt->PacketRing[devExt->PacketRead];
                devExt->PacketRead = (devExt->PacketRead + 1) % PADBRIDGE_PACKET_RING_CAPACITY;
                devExt->PacketCount--;
            }
            KeReleaseSpinLock(&g_PadBridgeDeviceExtension->StateLock, oldIrql);
            batch->Count = count;
            information = sizeof(ULONG) + count * sizeof(PADBRIDGE_MOUSE_PACKET);
            status = STATUS_SUCCESS;
        }
        break;

    case PADBRIDGE_IOCTL_HEARTBEAT:
        InterlockedExchange64(&g_PadBridgeLastHeartbeatTicks, (LONG64)KeQueryInterruptTime());
        status = STATUS_SUCCESS;
        break;

    case PADBRIDGE_IOCTL_GET_STATUS:
        status = WdfRequestRetrieveOutputBuffer(Request, sizeof(PADBRIDGE_STATUS), &buffer, &length);
        if (NT_SUCCESS(status)) {
            result = (PADBRIDGE_STATUS*)buffer;
            RtlZeroMemory(result, sizeof(*result));
            result->Version = PADBRIDGE_PROTOCOL_VERSION;
            result->Mode = (ULONG)InterlockedCompareExchange(&g_PadBridgeMode, 0, 0);
            result->DriverReady = 1;
            result->LastHeartbeatTicks = (ULONGLONG)InterlockedCompareExchange64(&g_PadBridgeLastHeartbeatTicks, 0, 0);
            result->PacketTotal = (ULONG)InterlockedCompareExchange(&g_PadBridgePacketTotal, 0, 0);
            result->PacketDropped = (ULONG)InterlockedCompareExchange(&g_PadBridgePacketDropped, 0, 0);
            result->Connected = (ULONG)InterlockedCompareExchange(&g_PadBridgeConnected, 0, 0);
            result->AutoPassthrough = (ULONG)InterlockedCompareExchange(&g_PadBridgeAutoPassthrough, 0, 0);
            result->CallbackTotal = (ULONG)InterlockedCompareExchange(&g_PadBridgeCallbackTotal, 0, 0);
            information = sizeof(*result);
        }
        break;
    }

    WdfRequestCompleteWithInformation(Request, status, information);
}

NTSTATUS
MouFilter_EvtDeviceAdd(
    IN WDFDRIVER        Driver,
    IN PWDFDEVICE_INIT  DeviceInit
    )
/*++
Routine Description:

    EvtDeviceAdd is called by the framework in response to AddDevice
    call from the PnP manager. Here you can query the device properties
    using WdfFdoInitWdmGetPhysicalDevice/IoGetDeviceProperty and based
    on that, decide to create a filter device object and attach to the
    function stack.

    If you are not interested in filtering this particular instance of the
    device, you can just return STATUS_SUCCESS without creating a framework
    device.

Arguments:

    Driver - Handle to a framework driver object created in DriverEntry

    DeviceInit - Pointer to a framework-allocated WDFDEVICE_INIT structure.

Return Value:

    NTSTATUS

--*/   
{
    WDF_OBJECT_ATTRIBUTES   deviceAttributes;
    NTSTATUS                            status;
    WDFDEVICE                          hDevice;
    WDF_IO_QUEUE_CONFIG        ioQueueConfig;
    
    UNREFERENCED_PARAMETER(Driver);

    PAGED_CODE();

    DebugPrint(("Enter FilterEvtDeviceAdd \n"));

    //
    // Tell the framework that you are filter driver. Framework
    // takes care of inherting all the device flags & characterstics
    // from the lower device you are attaching to.
    //
    WdfFdoInitSetFilter(DeviceInit);

    WdfDeviceInitSetDeviceType(DeviceInit, FILE_DEVICE_MOUSE);

    WDF_OBJECT_ATTRIBUTES_INIT_CONTEXT_TYPE(&deviceAttributes,
        DEVICE_EXTENSION);

    
    //
    // Create a framework device object.  This call will in turn create
    // a WDM deviceobject, attach to the lower stack and set the
    // appropriate flags and attributes.
    //
    status = WdfDeviceCreate(&DeviceInit, &deviceAttributes, &hDevice);
    if (!NT_SUCCESS(status)) {
        DebugPrint(("WdfDeviceCreate failed with status code 0x%x\n", status));
        return status;
    }

    {
        PDEVICE_EXTENSION devExt = FilterGetData(hDevice);
        RtlZeroMemory(devExt, sizeof(*devExt));
        devExt->Mode = PADBRIDGE_MODE_PASSTHROUGH;
        devExt->LastHeartbeatTicks = KeQueryInterruptTime();
        KeInitializeSpinLock(&devExt->StateLock);
        devExt->Removing = FALSE;
        g_PadBridgeDeviceExtension = devExt;
    }


    //
    // Configure the default queue to be Parallel. Do not use sequential queue
    // if this driver is going to be filtering PS2 ports because it can lead to
    // deadlock. The PS2 port driver sends a request to the top of the stack when it
    // receives an ioctl request and waits for it to be completed. If you use a
    // a sequential queue, this request will be stuck in the queue because of the 
    // outstanding ioctl request sent earlier to the port driver.
    //
    WDF_IO_QUEUE_CONFIG_INIT_DEFAULT_QUEUE(&ioQueueConfig,
                             WdfIoQueueDispatchParallel);

    //
    // Framework by default creates non-power managed queues for
    // filter drivers.
    //
    ioQueueConfig.EvtIoInternalDeviceControl = MouFilter_EvtIoInternalDeviceControl;

    status = WdfIoQueueCreate(hDevice,
                            &ioQueueConfig,
                            WDF_NO_OBJECT_ATTRIBUTES,
                            WDF_NO_HANDLE // pointer to default queue
                            );
    if (!NT_SUCCESS(status)) {
        DebugPrint( ("WdfIoQueueCreate failed 0x%x\n", status));
        return status;
    }

    return status;
}



VOID
MouFilter_DispatchPassThrough(
    _In_ WDFREQUEST Request,
    _In_ WDFIOTARGET Target
    )
/*++
Routine Description:

    Passes a request on to the lower driver.


--*/
{
    //
    // Pass the IRP to the target
    //
 
    WDF_REQUEST_SEND_OPTIONS options;
    BOOLEAN ret;
    NTSTATUS status = STATUS_SUCCESS;

    //
    // We are not interested in post processing the IRP so 
    // fire and forget.
    //
    WDF_REQUEST_SEND_OPTIONS_INIT(&options,
                                  WDF_REQUEST_SEND_OPTION_SEND_AND_FORGET);

    ret = WdfRequestSend(Request, Target, &options);

    if (ret == FALSE) {
        status = WdfRequestGetStatus (Request);
        DebugPrint( ("WdfRequestSend failed: 0x%x\n", status));
        WdfRequestComplete(Request, status);
    }

    return;
}           

VOID
MouFilter_EvtIoInternalDeviceControl(
    IN WDFQUEUE      Queue,
    IN WDFREQUEST    Request,
    IN size_t        OutputBufferLength,
    IN size_t        InputBufferLength,
    IN ULONG         IoControlCode
    )
/*++

Routine Description:

    This routine is the dispatch routine for internal device control requests.
    There are two specific control codes that are of interest:
    
    IOCTL_INTERNAL_MOUSE_CONNECT:
        Store the old context and function pointer and replace it with our own.
        This makes life much simpler than intercepting IRPs sent by the RIT and
        modifying them on the way back up.
                                      
    IOCTL_INTERNAL_I8042_HOOK_MOUSE:
        Add in the necessary function pointers and context values so that we can
        alter how the ps/2 mouse is initialized.
                                            
    NOTE:  Handling IOCTL_INTERNAL_I8042_HOOK_MOUSE is *NOT* necessary if 
           all you want to do is filter MOUSE_INPUT_DATAs.  You can remove
           the handling code and all related device extension fields and 
           functions to conserve space.
                                         

--*/
{
    
    PDEVICE_EXTENSION           devExt;
    PCONNECT_DATA               connectData;
    PINTERNAL_I8042_HOOK_MOUSE  hookMouse;
    NTSTATUS                   status = STATUS_SUCCESS;
    WDFDEVICE                 hDevice;
    size_t                           length; 

    UNREFERENCED_PARAMETER(OutputBufferLength);
    UNREFERENCED_PARAMETER(InputBufferLength);

    PAGED_CODE();

    hDevice = WdfIoQueueGetDevice(Queue);
    devExt = FilterGetData(hDevice);
    InterlockedIncrement(&g_PadBridgeCallbackTotal);

    switch (IoControlCode) {

    //
    // Connect a mouse class device driver to the port driver.
    //
    case IOCTL_INTERNAL_MOUSE_CONNECT:
        //
        // Only allow one connection.
        //
        if (devExt->UpperConnectData.ClassService != NULL) {
            status = STATUS_SHARING_VIOLATION;
            break;
        }
        
        //
        // Copy the connection parameters to the device extension.
        //
         status = WdfRequestRetrieveInputBuffer(Request,
                            sizeof(CONNECT_DATA),
                            &connectData,
                            &length);
        if(!NT_SUCCESS(status)){
            DebugPrint(("WdfRequestRetrieveInputBuffer failed %x\n", status));
            break;
        }

        
        devExt->UpperConnectData = *connectData;
        devExt->Connected = TRUE;
        InterlockedExchange(&g_PadBridgeConnected, 1);

        //
        // Hook into the report chain.  Everytime a mouse packet is reported to
        // the system, MouFilter_ServiceCallback will be called
        //
        connectData->ClassDeviceObject = WdfDeviceWdmGetDeviceObject(hDevice);
        connectData->ClassService = MouFilter_ServiceCallback;

        break;

    //
    // Disconnect a mouse class device driver from the port driver.
    //
    case IOCTL_INTERNAL_MOUSE_DISCONNECT:

        //
        // Clear the connection parameters in the device extension.
        //
        // devExt->UpperConnectData.ClassDeviceObject = NULL;
        // devExt->UpperConnectData.ClassService = NULL;

        devExt->Connected = FALSE;
        InterlockedExchange(&g_PadBridgeConnected, 0);
        RtlZeroMemory(&devExt->UpperConnectData, sizeof(devExt->UpperConnectData));
        InterlockedExchange(&devExt->Mode, PADBRIDGE_MODE_PASSTHROUGH);
        status = STATUS_SUCCESS;
        break;

    //
    // Attach this driver to the initialization and byte processing of the 
    // i8042 (ie PS/2) mouse.  This is only necessary if you want to do PS/2
    // specific functions, otherwise hooking the CONNECT_DATA is sufficient
    //
    case IOCTL_INTERNAL_I8042_HOOK_MOUSE:   

          DebugPrint(("hook mouse received!\n"));
        
        // Get the input buffer from the request
        // (Parameters.DeviceIoControl.Type3InputBuffer)
        //
        status = WdfRequestRetrieveInputBuffer(Request,
                            sizeof(INTERNAL_I8042_HOOK_MOUSE),
                            &hookMouse,
                            &length);
        if(!NT_SUCCESS(status)){
            DebugPrint(("WdfRequestRetrieveInputBuffer failed %x\n", status));
            break;
        }
      
        //
        // Set isr routine and context and record any values from above this driver
        //
        devExt->UpperContext = hookMouse->Context;
        hookMouse->Context = (PVOID) devExt;

        if (hookMouse->IsrRoutine) {
            devExt->UpperIsrHook = hookMouse->IsrRoutine;
        }
        hookMouse->IsrRoutine = (PI8042_MOUSE_ISR) MouFilter_IsrHook;

        //
        // Store all of the other functions we might need in the future
        //
        devExt->IsrWritePort = hookMouse->IsrWritePort;
        devExt->CallContext = hookMouse->CallContext;
        devExt->QueueMousePacket = hookMouse->QueueMousePacket;

        status = STATUS_SUCCESS;
        break;

    //
    // Might want to capture this in the future.  For now, then pass it down
    // the stack.  These queries must be successful for the RIT to communicate
    // with the mouse.
    //
    case IOCTL_MOUSE_QUERY_ATTRIBUTES:
    default:
        break;
    }

    if (!NT_SUCCESS(status)) {
        WdfRequestComplete(Request, status);
        return ;
    }

    MouFilter_DispatchPassThrough(Request,WdfDeviceGetIoTarget(hDevice));
}


BOOLEAN
MouFilter_IsrHook (
    PVOID         DeviceExtension, 
    PMOUSE_INPUT_DATA       CurrentInput, 
    POUTPUT_PACKET          CurrentOutput,
    UCHAR                   StatusByte,
    PUCHAR                  DataByte,
    PBOOLEAN                ContinueProcessing,
    PMOUSE_STATE            MouseState,
    PMOUSE_RESET_SUBSTATE   ResetSubState
)
/*++

Remarks:
    i8042prt specific code, if you are writing a packet only filter driver, you
    can remove this function

Arguments:

    DeviceExtension - Our context passed during IOCTL_INTERNAL_I8042_HOOK_MOUSE
    
    CurrentInput - Current input packet being formulated by processing all the
                    interrupts

    CurrentOutput - Current list of bytes being written to the mouse or the
                    i8042 port.
                    
    StatusByte    - Byte read from I/O port 60 when the interrupt occurred                                            
    
    DataByte      - Byte read from I/O port 64 when the interrupt occurred. 
                    This value can be modified and i8042prt will use this value
                    if ContinueProcessing is TRUE

    ContinueProcessing - If TRUE, i8042prt will proceed with normal processing of
                         the interrupt.  If FALSE, i8042prt will return from the
                         interrupt after this function returns.  Also, if FALSE,
                         it is this functions responsibilityt to report the input
                         packet via the function provided in the hook IOCTL or via
                         queueing a DPC within this driver and calling the
                         service callback function acquired from the connect IOCTL
                                             
Return Value:

    Status is returned.

  --+*/
{
    PDEVICE_EXTENSION   devExt;
    BOOLEAN             retVal = TRUE;

    devExt = DeviceExtension;
    
    if (devExt->UpperIsrHook) {
        retVal = (*devExt->UpperIsrHook) (devExt->UpperContext,
                            CurrentInput,
                            CurrentOutput,
                            StatusByte,
                            DataByte,
                            ContinueProcessing,
                            MouseState,
                            ResetSubState
            );

        if (!retVal || !(*ContinueProcessing)) {
            return retVal;
        }
    }

    *ContinueProcessing = TRUE;
    return retVal;
}

    

VOID
MouFilter_ServiceCallback(
    IN PDEVICE_OBJECT DeviceObject,
    IN PMOUSE_INPUT_DATA InputDataStart,
    IN PMOUSE_INPUT_DATA InputDataEnd,
    IN OUT PULONG InputDataConsumed
    )
/*++

Routine Description:

    Called when there are mouse packets to report to the RIT.  You can do 
    anything you like to the packets.  For instance:
    
    o Drop a packet altogether
    o Mutate the contents of a packet 
    o Insert packets into the stream 
                    
Arguments:

    DeviceObject - Context passed during the connect IOCTL
    
    InputDataStart - First packet to be reported
    
    InputDataEnd - One past the last packet to be reported.  Total number of
                   packets is equal to InputDataEnd - InputDataStart
    
    InputDataConsumed - Set to the total number of packets consumed by the RIT
                        (via the function pointer we replaced in the connect
                        IOCTL)

Return Value:

    Status is returned.

--*/
{
    PDEVICE_EXTENSION   devExt;
    WDFDEVICE   hDevice;
    ULONG packetCount;
    ULONG index;
    KIRQL oldIrql;
    LONG mode;

    hDevice = WdfWdmDeviceGetWdfDeviceHandle(DeviceObject);

    devExt = FilterGetData(hDevice);

    if (InputDataStart == NULL || InputDataEnd == NULL || InputDataEnd < InputDataStart) {
        *InputDataConsumed = 0;
        return;
    }

    packetCount = (ULONG)(InputDataEnd - InputDataStart);

    if ((KeQueryInterruptTime() - (ULONGLONG)InterlockedCompareExchange64(&g_PadBridgeLastHeartbeatTicks, 0, 0)) >
        ((ULONGLONG)PADBRIDGE_HEARTBEAT_TIMEOUT_MS * 10000ULL)) {
        InterlockedExchange(&g_PadBridgeMode, PADBRIDGE_MODE_PASSTHROUGH);
    }

    mode = InterlockedCompareExchange(&g_PadBridgeMode,
                                      PADBRIDGE_MODE_PASSTHROUGH,
                                      PADBRIDGE_MODE_PASSTHROUGH);
    if (mode == PADBRIDGE_MODE_CAPTURE || mode == PADBRIDGE_MODE_CAPTURE_MOTION) {
        KeAcquireSpinLock(&devExt->StateLock, &oldIrql);
        for (index = 0; index < packetCount; ++index) {
            PMOUSE_INPUT_DATA input = &InputDataStart[index];
            if (devExt->PacketCount == PADBRIDGE_PACKET_RING_CAPACITY) {
                devExt->PacketDropped++;
                InterlockedIncrement(&g_PadBridgePacketDropped);
                continue;
            }

            devExt->PacketRing[devExt->PacketWrite].LastX = input->LastX;
            devExt->PacketRing[devExt->PacketWrite].LastY = input->LastY;
            devExt->PacketRing[devExt->PacketWrite].ButtonFlags = input->ButtonFlags;
            devExt->PacketRing[devExt->PacketWrite].ButtonData = input->ButtonData;
            devExt->PacketRing[devExt->PacketWrite].ExtraInformation = input->ExtraInformation;
            devExt->PacketWrite = (devExt->PacketWrite + 1) % PADBRIDGE_PACKET_RING_CAPACITY;
            devExt->PacketCount++;
            devExt->PacketTotal++;
            InterlockedIncrement(&g_PadBridgePacketTotal);
        }
        KeReleaseSpinLock(&devExt->StateLock, oldIrql);

        if (mode == PADBRIDGE_MODE_CAPTURE_MOTION) {
            for (index = 0; index < packetCount; ++index) {
                MOUSE_INPUT_DATA buttonPacket = InputDataStart[index];
                ULONG buttonPacketsConsumed = 0;

                if (buttonPacket.ButtonFlags == 0 && buttonPacket.RawButtons == 0) {
                    continue;
                }

                buttonPacket.LastX = 0;
                buttonPacket.LastY = 0;
                (*(PSERVICE_CALLBACK_ROUTINE)devExt->UpperConnectData.ClassService)(
                    devExt->UpperConnectData.ClassDeviceObject,
                    &buttonPacket,
                    &buttonPacket + 1,
                    &buttonPacketsConsumed);
            }
        }

        *InputDataConsumed = packetCount;
        return;
    }

    //
    // UpperConnectData must be called at DISPATCH
    //
    (*(PSERVICE_CALLBACK_ROUTINE) devExt->UpperConnectData.ClassService)(
        devExt->UpperConnectData.ClassDeviceObject,
        InputDataStart,
        InputDataEnd,
        InputDataConsumed
        );
} 

#pragma warning(pop)
