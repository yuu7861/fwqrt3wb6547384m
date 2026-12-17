using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
using PadBridge.Core.Mapping;
using PadBridge.Core.Native;

namespace PadBridge.Core.Input;

public readonly record struct DriverInputDiagnostics(
    int PacketCount,
    bool GetPacketsSucceeded,
    uint Connected,
    uint PacketTotal,
    uint PacketDropped,
    uint AutoPassthrough,
    uint CallbackTotal);

public sealed class PadBridgeDriverClient : IDisposable
{
    private readonly SafeFileHandle? _handle;
    private readonly Timer? _heartbeatTimer;
    private int _disposed;

    public int ConnectionError { get; private set; }
    public int LastPacketCount { get; private set; }
    public bool LastGetPacketsSucceeded { get; private set; }

    public PadBridgeDriverClient()
    {
        try
        {
            _handle = NativeMethods.CreateFile(
                PadBridgeDriverProtocol.Win32DeviceName,
                NativeMethods.GenericRead | NativeMethods.GenericWrite,
                NativeMethods.FileShareRead | NativeMethods.FileShareWrite,
                IntPtr.Zero,
                NativeMethods.OpenExisting,
                0,
                IntPtr.Zero);

            if (_handle.IsInvalid)
            {
                ConnectionError = Marshal.GetLastWin32Error();
                _handle.Dispose();
                _handle = null;
                return;
            }

            if (!NativeMethods.DeviceIoControl(
                    _handle,
                    PadBridgeDriverProtocol.GetStatus,
                    IntPtr.Zero,
                    0,
                    out PadBridgeDriverProtocol.Status status,
                    (uint)Marshal.SizeOf<PadBridgeDriverProtocol.Status>(),
                    out var bytesReturned,
                    IntPtr.Zero)
                || bytesReturned < (uint)Marshal.SizeOf<PadBridgeDriverProtocol.Status>()
                || status.DriverReady != 1
                || status.Version != PadBridgeDriverProtocol.ProtocolVersion)
            {
                ConnectionError = Marshal.GetLastWin32Error();
                _handle.Dispose();
                _handle = null;
                return;
            }

            _heartbeatTimer = new Timer(static state => ((PadBridgeDriverClient)state!).SendHeartbeat(), this,
                TimeSpan.FromMilliseconds(250), TimeSpan.FromMilliseconds(250));
        }
        catch
        {
            ConnectionError = Marshal.GetLastWin32Error();
            _handle = null;
        }
    }

    public bool TryDrainPackets(InputSnapshot snapshot, out int packetCount)
    {
        packetCount = 0;
        LastPacketCount = 0;
        LastGetPacketsSucceeded = false;
        if (!IsAvailable)
        {
            return false;
        }

        var packetSize = Marshal.SizeOf<PadBridgeDriverProtocol.MousePacket>();
        var size = sizeof(uint) + packetSize * PadBridgeDriverProtocol.PacketBatchCapacity;
        var buffer = Marshal.AllocHGlobal(size);
        try
        {
            if (!NativeMethods.DeviceIoControl(_handle!, PadBridgeDriverProtocol.GetPackets,
                    IntPtr.Zero, 0, buffer, (uint)size, out var bytesReturned, IntPtr.Zero)
                || bytesReturned < sizeof(uint))
            {
                return false;
            }

            var count = Math.Min(Marshal.ReadInt32(buffer), PadBridgeDriverProtocol.PacketBatchCapacity);
            if (bytesReturned < (uint)(sizeof(uint) + count * packetSize))
            {
                packetCount = 0;
                return false;
            }

            packetCount = count;
            LastPacketCount = count;
            LastGetPacketsSucceeded = true;
            var offset = sizeof(uint);
            for (var i = 0; i < count; i++)
            {
                var packet = Marshal.PtrToStructure<PadBridgeDriverProtocol.MousePacket>(buffer + offset);
                snapshot.AddMouseDelta(packet.LastX, packet.LastY);
                ApplyButtonFlags(snapshot, packet.ButtonFlags);
                offset += packetSize;
            }

            return true;
        }
        catch
        {
            packetCount = 0;
            return false;
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    private static void ApplyButtonFlags(InputSnapshot snapshot, ushort flags)
    {
        ApplyButton(snapshot, flags, 0x0001, 0x0002, MouseButton.Left);
        ApplyButton(snapshot, flags, 0x0004, 0x0008, MouseButton.Right);
        ApplyButton(snapshot, flags, 0x0010, 0x0020, MouseButton.Middle);
        ApplyButton(snapshot, flags, 0x0040, 0x0080, MouseButton.X1);
        ApplyButton(snapshot, flags, 0x0100, 0x0200, MouseButton.X2);
    }

    private static void ApplyButton(
        InputSnapshot snapshot,
        ushort flags,
        ushort downFlag,
        ushort upFlag,
        MouseButton button)
    {
        if ((flags & downFlag) != 0)
        {
            snapshot.SetMouseButton(button, true);
        }

        if ((flags & upFlag) != 0)
        {
            snapshot.SetMouseButton(button, false);
        }
    }

    public bool IsAvailable => _handle is { IsInvalid: false } && Volatile.Read(ref _disposed) == 0;

    public bool SetMode(bool capture)
        => SetMode(capture ? PadBridgeDriverProtocol.ModeCapture : PadBridgeDriverProtocol.ModePassthrough);

    public bool SetMouseMotionCapture(bool capture)
        => SetMode(capture
            ? PadBridgeDriverProtocol.ModeCaptureMotion
            : PadBridgeDriverProtocol.ModePassthrough);

    private bool SetMode(uint mode)
    {
        if (!IsAvailable)
        {
            return false;
        }

        try
        {
            var request = new PadBridgeDriverProtocol.ModeRequest
            {
                Version = PadBridgeDriverProtocol.ProtocolVersion,
                Mode = mode
            };

            return NativeMethods.DeviceIoControl(
                _handle!,
                PadBridgeDriverProtocol.SetMode,
                ref request,
                (uint)Marshal.SizeOf<PadBridgeDriverProtocol.ModeRequest>(),
                IntPtr.Zero,
                0,
                out _,
                IntPtr.Zero);
        }
        catch
        {
            return false;
        }
    }

    public bool TryGetStatus(out PadBridgeDriverProtocol.Status status)
    {
        status = default;
        if (!IsAvailable)
        {
            return false;
        }

        try
        {
            return NativeMethods.DeviceIoControl(
                _handle!,
                PadBridgeDriverProtocol.GetStatus,
                IntPtr.Zero,
                0,
                out status,
                (uint)Marshal.SizeOf<PadBridgeDriverProtocol.Status>(),
                out _,
                IntPtr.Zero);
        }
        catch
        {
            status = default;
            return false;
        }
    }

    private void SendHeartbeat()
    {
        if (!IsAvailable)
        {
            return;
        }

        try
        {
            _ = NativeMethods.DeviceIoControl(
                _handle!,
                PadBridgeDriverProtocol.Heartbeat,
                IntPtr.Zero,
                0,
                IntPtr.Zero,
                0,
                out _,
                IntPtr.Zero);
        }
        catch
        {
        }
    }

    public void Dispose()
    {
        if (Volatile.Read(ref _disposed) != 0)
        {
            return;
        }

        try
        {
            if (_handle is { IsInvalid: false })
            {
                SetMode(false);
            }
        }
        catch
        {
        }

        Interlocked.Exchange(ref _disposed, 1);
        _heartbeatTimer?.Dispose();
        _handle?.Dispose();
    }
}
