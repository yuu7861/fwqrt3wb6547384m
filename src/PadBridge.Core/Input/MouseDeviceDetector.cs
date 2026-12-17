using PadBridge.Core.Native;

namespace PadBridge.Core.Input;

public sealed record MouseDeviceInfo(string DevicePath, string? HardwareId);

public static class MouseDeviceDetector
{
    public static MouseDeviceInfo? TryGetInfo(IntPtr deviceHandle)
    {
        if (deviceHandle == IntPtr.Zero)
        {
            return null;
        }

        uint characterCount = 0;
        if (NativeMethods.GetRawInputDeviceInfo(
                deviceHandle,
                Native.NativeMethods.RidDeviceName,
                null,
                ref characterCount) == uint.MaxValue
            || characterCount == 0)
        {
            return null;
        }

        var path = new System.Text.StringBuilder((int)characterCount + 1);
        if (NativeMethods.GetRawInputDeviceInfo(
                deviceHandle,
                Native.NativeMethods.RidDeviceName,
                path,
                ref characterCount) == uint.MaxValue)
        {
            return null;
        }

        var devicePath = path.ToString();
        return new MouseDeviceInfo(devicePath, ExtractHardwareId(devicePath));
    }

    private static string? ExtractHardwareId(string devicePath)
    {
        var parts = devicePath.Split('#', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 2 || !parts[0].Contains("HID", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        // Device paths begin with \\?\HID#, while INF hardware IDs use
        // the normalized HID\VID_... form without the device-path prefix.
        return $"HID\\{parts[1]}";
    }
}