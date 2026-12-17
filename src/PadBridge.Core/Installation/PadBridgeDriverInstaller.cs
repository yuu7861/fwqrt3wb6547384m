using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;

namespace PadBridge.Core.Installation;

public sealed record DriverInstallResult(bool Succeeded, int ExitCode, string Message);
public sealed record DriverPackageQueryResult(
    bool Succeeded,
    IReadOnlyList<string> PublishedNames,
    string Message);

public static class PadBridgeDriverInstaller
{
    /// <summary>Checks whether the INF contains the specified hardware ID.</summary>
    public static bool InfContainsHardwareId(string infPath, string hardwareId)
    {
        if (!File.Exists(infPath) || string.IsNullOrWhiteSpace(hardwareId))
        {
            return false;
        }

        var normalizedHardwareId = NormalizeHardwareId(hardwareId);
        return File.ReadLines(infPath)
            .Where(line => !line.TrimStart().StartsWith(';'))
            .Any(line => line.Contains(normalizedHardwareId, StringComparison.OrdinalIgnoreCase));
    }

    public static string? FindInf()
    {
        var candidates = new List<string>
        {
            Path.Combine(AppContext.BaseDirectory, "PadBridge.MouseFilter.inf")
        };

        for (var directory = new DirectoryInfo(AppContext.BaseDirectory);
             directory is not null;
             directory = directory.Parent)
        {
            candidates.Add(Path.Combine(
                directory.FullName,
                "driver",
                "PadBridge.MouseFilter",
                "x64",
                "Debug",
                "PadBridge.MouseFilter",
                "PadBridge.MouseFilter.inf"));
        }

        return candidates.FirstOrDefault(File.Exists);
    }

    public static DriverInstallResult Install(string infPath)
    {
        if (!File.Exists(infPath))
        {
            return new(false, -1, $"INFが見つかりません: {infPath}");
        }

        var arguments = $"/add-driver {Quote(infPath)} /install";
        try
        {
            using var process = Process.Start(new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.SystemDirectory, "pnputil.exe"),
                Arguments = arguments,
                UseShellExecute = true,
                Verb = "runas",
                WorkingDirectory = Path.GetDirectoryName(infPath)!
            });

            if (process is null)
            {
                return new(false, -1, "pnputilを起動できませんでした。");
            }

            process.WaitForExit();
            return process.ExitCode == 0
                ? new(true, process.ExitCode, "ドライバーのインストールまたは更新が完了しました。")
                : process.ExitCode == 259
                    ? new(true, process.ExitCode,
                        "ドライバーパッケージは既に登録済みで、対象デバイスは最新の状態です。")
                : new(false, process.ExitCode,
                    $"ドライバーのインストールに失敗しました（終了コード: {process.ExitCode}）。対象HWIDがINFに含まれているか、署名とテストモードを確認してください。");
        }
        catch (System.ComponentModel.Win32Exception ex) when (ex.NativeErrorCode == 1223)
        {
            return new(false, ex.NativeErrorCode, "管理者権限の確認がキャンセルされました。");
        }
        catch (Exception ex)
        {
            return new(false, -1, $"ドライバーインストーラーの起動に失敗しました: {ex.Message}");
        }
    }

    public static Task<DriverInstallResult> InstallAsync(string infPath) =>
        Task.Run(() => Install(infPath));

    public static DriverPackageQueryResult FindInstalledPackages()
    {
        try
        {
            using var process = Process.Start(new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.SystemDirectory, "pnputil.exe"),
                Arguments = "/enum-drivers",
                UseShellExecute = false,
                RedirectStandardOutput = true,
                CreateNoWindow = true
            });

            if (process is null)
            {
                return new(false, [], "pnputilを起動できませんでした。");
            }

            var output = process.StandardOutput.ReadToEnd();
            process.WaitForExit();
            if (process.ExitCode != 0)
            {
                return new(false, [], $"ドライバーパッケージ一覧の取得に失敗しました（終了コード: {process.ExitCode}）。");
            }

            var packages = output
                .Split(["\r\n\r\n", "\n\n"], StringSplitOptions.RemoveEmptyEntries)
                .Where(block => Regex.IsMatch(
                    block,
                    @"(?im)^[^\r\n]*\bPadBridge\.MouseFilter\.inf\s*$"))
                .Select(block => Regex.Match(block, @"(?im)^[^\r\n]*\b(oem\d+\.inf)\s*$"))
                .Where(match => match.Success)
                .Select(match => match.Groups[1].Value)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();

            return new(true, packages, packages.Length == 0
                ? "インストール済みのPadBridgeマウスドライバーは見つかりませんでした。"
                : $"PadBridgeマウスドライバーを{packages.Length}件検出しました。");
        }
        catch (Exception ex)
        {
            return new(false, [], $"ドライバーパッケージ一覧の取得に失敗しました: {ex.Message}");
        }
    }

    public static DriverInstallResult Uninstall(IReadOnlyCollection<string> publishedNames)
    {
        var packages = publishedNames
            .Where(name => Regex.IsMatch(name, @"^oem\d+\.inf$", RegexOptions.IgnoreCase))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (packages.Length == 0)
        {
            return new(false, -1, "削除対象のPadBridgeドライバーパッケージがありません。");
        }

        var pnputilPath = Path.Combine(Environment.SystemDirectory, "pnputil.exe");
        var commands = packages.Select(package =>
            $"& '{pnputilPath.Replace("'", "''")}' /delete-driver {package} /uninstall; "
            + "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }");
        var script = string.Join("; ", commands);
        var encodedCommand = Convert.ToBase64String(Encoding.Unicode.GetBytes(script));
        try
        {
            using var process = Process.Start(new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe"),
                Arguments = $"-NoProfile -EncodedCommand {encodedCommand}",
                UseShellExecute = true,
                Verb = "runas",
                WorkingDirectory = AppContext.BaseDirectory
            });

            if (process is null)
            {
                return new(false, -1, "ドライバーアンインストーラーを起動できませんでした。");
            }

            process.WaitForExit();
            return process.ExitCode == 0
                ? new(true, process.ExitCode, $"PadBridgeマウスドライバー{packages.Length}件をアンインストールしました。")
                : new(false, process.ExitCode,
                    $"ドライバーのアンインストールに失敗しました（終了コード: {process.ExitCode}）。管理者権限とデバイスの状態を確認してください。");
        }
        catch (System.ComponentModel.Win32Exception ex) when (ex.NativeErrorCode == 1223)
        {
            return new(false, ex.NativeErrorCode, "管理者権限の確認がキャンセルされました。");
        }
        catch (Exception ex)
        {
            return new(false, -1, $"ドライバーアンインストーラーの起動に失敗しました: {ex.Message}");
        }
    }

    public static Task<DriverPackageQueryResult> FindInstalledPackagesAsync() =>
        Task.Run(FindInstalledPackages);

    public static Task<DriverInstallResult> UninstallAsync(IReadOnlyCollection<string> publishedNames) =>
        Task.Run(() => Uninstall(publishedNames));

    private static string Quote(string value) => $"\"{value.Replace("\"", "\\\"")}\"";

    private static string NormalizeHardwareId(string hardwareId)
    {
        var normalized = hardwareId.Trim().Replace("/", "\\");
        if (normalized.StartsWith("\\\\?\\", StringComparison.OrdinalIgnoreCase))
        {
            normalized = normalized[4..];
        }

        return normalized;
    }
}