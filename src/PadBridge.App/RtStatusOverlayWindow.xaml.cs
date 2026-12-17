using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using PadBridge.Core.Input;

namespace PadBridge.App;

public partial class RtStatusOverlayWindow : Window
{
    private const int GwlExStyle = -20;
    private const int WsExTransparent = 0x00000020;
    private const int WsExToolWindow = 0x00000080;
    private const int WsExNoActivate = 0x08000000;

    public RtStatusOverlayWindow()
    {
        InitializeComponent();
        PositionAtTopRight();
    }

    public void ShowOverlay()
    {
        if (!IsVisible)
        {
            Show();
        }

        Topmost = true;
    }

    public void UpdateStatus(TrigBridgeStatus status)
    {
        var firing = status.OutputRt > 30;
        StateText.Text = firing ? "RT 発射" : "RT 待機";
        StateText.Foreground = firing ? Brushes.LightGreen : Brushes.LightGray;

        var instruction = !status.MappingOpen || !status.Alive || !status.MagicValid || !status.Enabled
            ? "指示なし"
            : status.Want switch
            {
                0 => "未関与",
                1 => "押せ",
                2 => "解放",
                _ => $"不明({status.Want})"
            };
        DetailText.Text =
            $"入力 {status.InputRt}/255  |  指示 {instruction}  |  {(status.Overridden ? "上書き" : "素通し")}";
    }

    private void PositionAtTopRight()
    {
        var workArea = SystemParameters.WorkArea;
        Left = workArea.Right - Width - 16;
        Top = workArea.Top + 16;
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        var handle = new WindowInteropHelper(this).Handle;
        var extendedStyle = GetWindowLongPtr(handle, GwlExStyle).ToInt64();
        extendedStyle |= WsExTransparent | WsExToolWindow | WsExNoActivate;
        SetWindowLongPtr(handle, GwlExStyle, new IntPtr(extendedStyle));
    }

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", SetLastError = true)]
    private static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)]
    private static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);
}
