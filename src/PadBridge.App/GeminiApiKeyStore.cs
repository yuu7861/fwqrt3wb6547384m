using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace PadBridge.App;

internal sealed class GeminiApiKeyStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("PadBridge Gemini API keys v1");
    private const int MaximumKeys = 5;

    public GeminiApiKeyStore(string path)
    {
        Path = path;
    }

    private string Path { get; }

    public List<string> Load()
    {
        if (!File.Exists(Path))
        {
            return new List<string>();
        }

        var encrypted = File.ReadAllBytes(Path);
        var decrypted = Unprotect(encrypted);
        try
        {
            var keys = JsonSerializer.Deserialize<List<string>>(decrypted)
                ?? throw new InvalidDataException("Saved Gemini keys are invalid.");
            if (keys.Count > MaximumKeys || keys.Any(string.IsNullOrWhiteSpace))
            {
                throw new InvalidDataException("Saved Gemini key list is invalid.");
            }

            return keys;
        }
        finally
        {
            CryptographicOperations.ZeroMemory(decrypted);
        }
    }

    public void Save(IReadOnlyCollection<string> keys)
    {
        if (keys.Count > MaximumKeys || keys.Any(string.IsNullOrWhiteSpace))
        {
            throw new ArgumentException($"Gemini key count must be between 0 and {MaximumKeys}.", nameof(keys));
        }

        var plainText = JsonSerializer.SerializeToUtf8Bytes(keys);
        byte[]? encrypted = null;
        try
        {
            encrypted = Protect(plainText);
            var directory = System.IO.Path.GetDirectoryName(Path)
                ?? throw new InvalidOperationException("Gemini key path must include a directory.");
            Directory.CreateDirectory(directory);
            var temporaryPath = Path + ".tmp";
            File.WriteAllBytes(temporaryPath, encrypted);
            File.Move(temporaryPath, Path, overwrite: true);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(plainText);
            if (encrypted is not null)
            {
                CryptographicOperations.ZeroMemory(encrypted);
            }
        }
    }

    private static byte[] Protect(byte[] data) => Transform(data, protect: true);

    private static byte[] Unprotect(byte[] data) => Transform(data, protect: false);

    private static byte[] Transform(byte[] data, bool protect)
    {
        var inputPointer = Marshal.AllocHGlobal(data.Length);
        var entropyPointer = Marshal.AllocHGlobal(Entropy.Length);
        Marshal.Copy(data, 0, inputPointer, data.Length);
        Marshal.Copy(Entropy, 0, entropyPointer, Entropy.Length);
        var input = new DataBlob { Length = data.Length, Data = inputPointer };
        var entropy = new DataBlob { Length = Entropy.Length, Data = entropyPointer };
        DataBlob output = default;

        try
        {
            var succeeded = protect
                ? CryptProtectData(ref input, "PadBridge Gemini API keys", ref entropy, IntPtr.Zero, IntPtr.Zero, 0, out output)
                : CryptUnprotectData(ref input, IntPtr.Zero, ref entropy, IntPtr.Zero, IntPtr.Zero, 0, out output);
            if (!succeeded)
            {
                throw new CryptographicException($"Windows user data protection failed (0x{Marshal.GetLastWin32Error():X8}).");
            }

            var result = new byte[output.Length];
            Marshal.Copy(output.Data, result, 0, output.Length);
            return result;
        }
        finally
        {
            ZeroAndFree(inputPointer, data.Length);
            ZeroAndFree(entropyPointer, Entropy.Length);
            if (output.Data != IntPtr.Zero)
            {
                ZeroMemory(output.Data, output.Length);
                LocalFree(output.Data);
            }
        }
    }

    private static void ZeroAndFree(IntPtr pointer, int length)
    {
        if (pointer == IntPtr.Zero)
        {
            return;
        }

        for (var offset = 0; offset < length; offset++)
        {
            Marshal.WriteByte(pointer, offset, 0);
        }

        Marshal.FreeHGlobal(pointer);
    }

    private static void ZeroMemory(IntPtr pointer, int length)
    {
        for (var offset = 0; offset < length; offset++)
        {
            Marshal.WriteByte(pointer, offset, 0);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct DataBlob
    {
        public int Length;
        public IntPtr Data;
    }

    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CryptProtectData(
        ref DataBlob input,
        string description,
        ref DataBlob optionalEntropy,
        IntPtr reserved,
        IntPtr prompt,
        int flags,
        out DataBlob output);

    [DllImport("crypt32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool CryptUnprotectData(
        ref DataBlob input,
        IntPtr description,
        ref DataBlob optionalEntropy,
        IntPtr reserved,
        IntPtr prompt,
        int flags,
        out DataBlob output);

    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr memory);
}
