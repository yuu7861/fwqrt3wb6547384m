#pragma once

#define PADBRIDGE_DEVICE_NAME L"\\Device\\PadBridgeMouseFilter"
#define PADBRIDGE_DOS_NAME L"\\DosDevices\\PadBridgeMouseFilter"
#define PADBRIDGE_WIN32_NAME L"\\.\\PadBridgeMouseFilter"

#define PADBRIDGE_IOCTL_SET_MODE \
	CTL_CODE(FILE_DEVICE_MOUSE, 0x800, METHOD_BUFFERED, FILE_ANY_ACCESS)
#define PADBRIDGE_IOCTL_HEARTBEAT \
	CTL_CODE(FILE_DEVICE_MOUSE, 0x801, METHOD_BUFFERED, FILE_ANY_ACCESS)
#define PADBRIDGE_IOCTL_GET_STATUS \
	CTL_CODE(FILE_DEVICE_MOUSE, 0x802, METHOD_BUFFERED, FILE_ANY_ACCESS)
#define PADBRIDGE_IOCTL_GET_PACKETS \
	CTL_CODE(FILE_DEVICE_MOUSE, 0x803, METHOD_BUFFERED, FILE_ANY_ACCESS)

#define PADBRIDGE_MODE_PASSTHROUGH 0u
#define PADBRIDGE_MODE_CAPTURE 1u
#define PADBRIDGE_MODE_CAPTURE_MOTION 2u

#define PADBRIDGE_PROTOCOL_VERSION 1u
#define PADBRIDGE_PACKET_BATCH_CAPACITY 64u

// Driver falls back to passthrough when this interval expires.
#define PADBRIDGE_HEARTBEAT_TIMEOUT_MS 1000u

typedef struct _PADBRIDGE_MODE_REQUEST {
	unsigned long Version;
	unsigned long Mode;
} PADBRIDGE_MODE_REQUEST;

typedef struct _PADBRIDGE_MOUSE_PACKET {
	long LastX;
	long LastY;
	unsigned short ButtonFlags;
	unsigned short ButtonData;
	unsigned long ExtraInformation;
} PADBRIDGE_MOUSE_PACKET;

typedef struct _PADBRIDGE_STATUS {
	unsigned long Version;
	unsigned long Mode;
	unsigned long DriverReady;
	unsigned long Reserved;
	unsigned __int64 LastHeartbeatTicks;
	unsigned long PacketTotal;
	unsigned long PacketDropped;
	unsigned long Connected;
	unsigned long AutoPassthrough;
 unsigned long CallbackTotal;
} PADBRIDGE_STATUS;

typedef struct _PADBRIDGE_PACKET_BATCH {
	unsigned long Count;
	PADBRIDGE_MOUSE_PACKET Packets[PADBRIDGE_PACKET_BATCH_CAPACITY];
} PADBRIDGE_PACKET_BATCH;
