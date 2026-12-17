using System.Runtime.InteropServices;

namespace PadBridge.Core.Input;

public static class PadBridgeDriverProtocol
{
    public const string Win32DeviceName = "\\\\.\\PadBridgeMouseFilter";
    public const uint FileDeviceMouse = 0x0000000F;
    public const uint MethodBuffered = 0;
    public const uint FileAnyAccess = 0;
    public const uint ProtocolVersion = 1;
    public const uint ModePassthrough = 0;
    public const uint ModeCapture = 1;
    public const uint ModeCaptureMotion = 2;
    public const int HeartbeatTimeoutMilliseconds = 1000;

    public static uint IoControlCode(uint function) =>
        (FileDeviceMouse << 16) | (FileAnyAccess << 14) | (function << 2) | MethodBuffered;

    public static readonly uint SetMode = IoControlCode(0x800);
    public static readonly uint Heartbeat = IoControlCode(0x801);
    public static readonly uint GetStatus = IoControlCode(0x802);
    public static readonly uint GetPackets = IoControlCode(0x803);
    public const int PacketBatchCapacity = 64;

    [StructLayout(LayoutKind.Sequential)]
    public struct ModeRequest
    {
        public uint Version;
        public uint Mode;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct Status
    {
        public uint Version;
        public uint Mode;
        public uint DriverReady;
        public uint Reserved;
        public ulong LastHeartbeatTicks;
        public uint PacketTotal;
        public uint PacketDropped;
        public uint Connected;
        public uint AutoPassthrough;
        public uint CallbackTotal;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MousePacket
    {
        public int LastX;
        public int LastY;
        public ushort ButtonFlags;
        public ushort ButtonData;
        public uint ExtraInformation;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PacketBatch
    {
        public uint Count;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = PacketBatchCapacity)]
        public MousePacket[] Packets;
    }
}
