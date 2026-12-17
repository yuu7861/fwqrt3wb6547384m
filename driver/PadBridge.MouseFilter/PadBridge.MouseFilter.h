/*++
Copyright (c) 2008  Microsoft Corporation

Module Name:

    PadBridge.MouseFilter.h

Abstract:

    This module contains the common private declarations for the mouse
    packet filter

Environment:

    kernel mode only

Notes:


Revision History:


--*/

#ifndef MOUFILTER_H
#define MOUFILTER_H

#include <ntddk.h>
#include <kbdmou.h>
#include <ntddmou.h>
#include <ntdd8042.h>
#include <wdf.h>
#include <wdmsec.h>
#include "PadBridgeProtocol.h"



#if DBG

#define TRAP()                      DbgBreakPoint()

#define DebugPrint(_x_) DbgPrint _x_

#else   // DBG

#define TRAP()

#define DebugPrint(_x_)

#endif

#define PADBRIDGE_PACKET_RING_CAPACITY 256

typedef struct _PADBRIDGE_CONTROL_CONTEXT {
    WDFTIMER HeartbeatTimer;
} PADBRIDGE_CONTROL_CONTEXT, *PPADBRIDGE_CONTROL_CONTEXT;

WDF_DECLARE_CONTEXT_TYPE_WITH_NAME(PADBRIDGE_CONTROL_CONTEXT, PadBridgeGetControlContext)

extern volatile LONG g_PadBridgeMode;
extern volatile LONG64 g_PadBridgeLastHeartbeatTicks;
extern volatile LONG g_PadBridgeConnected;
extern volatile LONG g_PadBridgePacketTotal;
extern volatile LONG g_PadBridgePacketDropped;
extern volatile LONG g_PadBridgeAutoPassthrough;
extern volatile LONG g_PadBridgeCallbackTotal;

 
typedef struct _DEVICE_EXTENSION
{
    volatile LONG Mode;
    ULONGLONG LastHeartbeatTicks;
    KSPIN_LOCK StateLock;
    PADBRIDGE_MOUSE_PACKET PacketRing[PADBRIDGE_PACKET_RING_CAPACITY];
    ULONG PacketRead;
    ULONG PacketWrite;
    ULONG PacketCount;
    ULONG PacketTotal;
    ULONG PacketDropped;
    BOOLEAN Connected;
    BOOLEAN Removing;
    UCHAR ReservedState[2];
 
     //
    // Previous hook routine and context
    //                               
    PVOID UpperContext;
     
    PI8042_MOUSE_ISR UpperIsrHook;

    //
    // Write to the mouse in the context of MouFilter_IsrHook
    //
    IN PI8042_ISR_WRITE_PORT IsrWritePort;

    //
    // Context for IsrWritePort, QueueMousePacket
    //
    IN PVOID CallContext;

    //
    // Queue the current packet (ie the one passed into MouFilter_IsrHook)
    // to be reported to the class driver
    //
    IN PI8042_QUEUE_PACKET QueueMousePacket;

    //
    // The real connect data that this driver reports to
    //
    CONNECT_DATA UpperConnectData;

  
} DEVICE_EXTENSION, *PDEVICE_EXTENSION;

extern PDEVICE_EXTENSION g_PadBridgeDeviceExtension;

WDF_DECLARE_CONTEXT_TYPE_WITH_NAME(DEVICE_EXTENSION,
                                        FilterGetData)
 
//
// Prototypes
//
DRIVER_INITIALIZE DriverEntry;
EVT_WDF_DRIVER_UNLOAD PadBridge_EvtDriverUnload;

EVT_WDF_DRIVER_DEVICE_ADD MouFilter_EvtDeviceAdd;
EVT_WDF_IO_QUEUE_IO_INTERNAL_DEVICE_CONTROL MouFilter_EvtIoInternalDeviceControl;
EVT_WDF_IO_QUEUE_IO_DEVICE_CONTROL PadBridge_EvtIoDeviceControl;
EVT_WDF_TIMER PadBridge_EvtHeartbeatTimer;
 


VOID
MouFilter_DispatchPassThrough(
     _In_ WDFREQUEST Request,
    _In_ WDFIOTARGET Target
    );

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
);

VOID
MouFilter_ServiceCallback(
    IN PDEVICE_OBJECT DeviceObject,
    IN PMOUSE_INPUT_DATA InputDataStart,
    IN PMOUSE_INPUT_DATA InputDataEnd,
    IN OUT PULONG InputDataConsumed
    );

#endif  // MOUFILTER_H



