using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using PadBridge.Core.Input;
using PadBridge.Core.Mapping;

namespace PadBridge.App;

public partial class RightStickJitterControl : UserControl
{
    private const float MaximumDirectionChangesPerSecond = 120f;

    private static readonly (GamepadTarget Target, string Label)[] AvailableGamepadButtons =
    [
        (GamepadTarget.ButtonA, "A"),
        (GamepadTarget.ButtonB, "B"),
        (GamepadTarget.ButtonX, "X"),
        (GamepadTarget.ButtonY, "Y"),
        (GamepadTarget.LeftShoulder, "LB"),
        (GamepadTarget.RightShoulder, "RB"),
        (GamepadTarget.LeftTrigger, "LT"),
        (GamepadTarget.RightTrigger, "RT"),
        (GamepadTarget.LeftThumb, "L3"),
        (GamepadTarget.RightThumb, "R3"),
        (GamepadTarget.Start, "Start"),
        (GamepadTarget.Back, "Back"),
        (GamepadTarget.Guide, "Guide"),
        (GamepadTarget.DpadUp, "十字キー 上"),
        (GamepadTarget.DpadDown, "十字キー 下"),
        (GamepadTarget.DpadLeft, "十字キー 左"),
        (GamepadTarget.DpadRight, "十字キー 右")
    ];

    private static readonly (float X, float Y)[] Directions =
    [
        (0f, 1f),
        (0.70710678f, 0.70710678f),
        (1f, 0f),
        (0.70710678f, -0.70710678f),
        (0f, -1f),
        (-0.70710678f, -0.70710678f),
        (-1f, 0f),
        (-0.70710678f, 0.70710678f)
    ];

    private readonly DispatcherTimer _timer;
    private readonly Stopwatch _clock = new();
    private InputSnapshot? _snapshot;
    private Func<bool>? _canJitter;
    private bool _loadingSettings = true;
    private bool _triggerDown;
    private int _lastMouseDirectionIndex = -1;

    public RightStickJitterControl()
    {
        InitializeComponent();
        foreach (var (target, label) in AvailableGamepadButtons)
        {
            GamepadButtonSelector.Items.Add(new ComboBoxItem { Content = label, Tag = target.ToString() });
        }

        GamepadButtonSelector.SelectedIndex = 0;
        PatternSelector.SelectedIndex = 0;
        _timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(4) };
        _timer.Tick += OnTimerTick;
        UpdateValueLabels();
        UpdateModeHelp();
        _loadingSettings = false;
    }

    public event EventHandler? SettingsChanged;

    public void ConfigurePlayback(InputSnapshot snapshot, Func<bool> canJitter)
    {
        _snapshot = snapshot;
        _canJitter = canJitter;
    }

    internal void LoadSettings(PadBridgeAppSettings settings)
    {
        _loadingSettings = true;
        try
        {
            EnabledCheck.IsChecked = settings.RightStickJitterEnabled;
            ModeSelector.SelectedValue = settings.RightStickJitterMode is "MouseInput"
                ? "MouseInput"
                : "StickOutput";
            PatternSelector.SelectedValue = settings.RightStickJitterPattern is "EightDirections"
                ? "EightDirections"
                : "Diagonal";
            StrengthSlider.Value = float.IsFinite(settings.RightStickJitterStrengthPercent)
                ? Math.Clamp(settings.RightStickJitterStrengthPercent, 1f, 100f)
                : 10f;
            SpeedSlider.Value = float.IsFinite(settings.RightStickJitterDirectionChangesPerSecond)
                ? Math.Clamp(settings.RightStickJitterDirectionChangesPerSecond, 1f, MaximumDirectionChangesPerSecond)
                : 8f;
            var button = AvailableGamepadButtons.Any(item =>
                item.Target.ToString() == settings.RightStickJitterTriggerButton)
                ? settings.RightStickJitterTriggerButton
                : GamepadTarget.ButtonA.ToString();
            GamepadButtonSelector.SelectedValue = button;
            UpdateValueLabels();
            UpdateModeHelp();
        }
        finally
        {
            _loadingSettings = false;
        }
    }

    internal void SaveSettingsTo(PadBridgeAppSettings settings)
    {
        settings.RightStickJitterEnabled = EnabledCheck.IsChecked == true;
        settings.RightStickJitterMode = SelectedMode;
        settings.RightStickJitterPattern = SelectedPattern;
        settings.RightStickJitterStrengthPercent = (float)Math.Clamp(StrengthSlider.Value, 1, 100);
        settings.RightStickJitterDirectionChangesPerSecond =
            (float)Math.Clamp(SpeedSlider.Value, 1, MaximumDirectionChangesPerSecond);
        settings.RightStickJitterTriggerButton = SelectedGamepadButton.ToString();
    }

    public void HandleMappedButtonInput(GamepadTarget button, bool isDown)
    {
        if (!Dispatcher.CheckAccess())
        {
            _ = Dispatcher.BeginInvoke(() => HandleMappedButtonInput(button, isDown));
            return;
        }

        if (SelectedGamepadButton != button || _triggerDown == isDown)
        {
            return;
        }

        _triggerDown = isDown;
        if (isDown)
        {
            if (EnabledCheck.IsChecked == true && _canJitter?.Invoke() == true)
            {
                StartJitter();
            }
        }
        else
        {
            StopJitter("ボタンを離したためジッターを停止しました。");
        }
    }

    public void StopForConversionShutdown()
    {
        _triggerDown = false;
        StopJitter("仮想パッドの変換停止によりジッターを停止しました。");
    }

    private string SelectedPattern =>
        (PatternSelector.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "Diagonal";

    private string SelectedMode =>
        (ModeSelector.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "StickOutput";

    private GamepadTarget SelectedGamepadButton =>
        Enum.TryParse<GamepadTarget>(
            (GamepadButtonSelector.SelectedItem as ComboBoxItem)?.Tag?.ToString(),
            out var button)
            ? button
            : GamepadTarget.ButtonA;

    private void OnTriggerButtonChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        _triggerDown = false;
        StopJitter("ジッタートリガーを変更しました。");
        RaiseSettingsChanged();
    }

    private void OnSettingsChanged(object sender, RoutedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        UpdateValueLabels();
        UpdateModeHelp();
        if (EnabledCheck.IsChecked != true)
        {
            StopJitter("ジッターは無効です。");
        }
        else if (_triggerDown && _canJitter?.Invoke() == true)
        {
            StartJitter();
        }

        RaiseSettingsChanged();
    }

    private void OnTimerTick(object? sender, EventArgs e)
    {
        if (EnabledCheck.IsChecked != true || !_triggerDown || _canJitter?.Invoke() != true)
        {
            StopForConversionShutdown();
            return;
        }

        var changesPerSecond = Math.Clamp(SpeedSlider.Value, 1, MaximumDirectionChangesPerSecond);
        var directionIndex = (int)Math.Floor(_clock.Elapsed.TotalSeconds * changesPerSecond);
        var (x, y) = SelectedPattern == "EightDirections"
            ? Directions[directionIndex % Directions.Length]
            : directionIndex % 2 == 0
                ? Directions[1]
                : Directions[5];
        if (SelectedMode == "MouseInput")
        {
            _snapshot?.SetRightStickJitter(0, 0);
            if (directionIndex != _lastMouseDirectionIndex)
            {
                var pixelAmplitude = (float)Math.Clamp(StrengthSlider.Value / 10, 0.1, 10);
                _snapshot?.AddRightStickJitterMouseDelta(x * pixelAmplitude, -y * pixelAmplitude);
                _lastMouseDirectionIndex = directionIndex;
            }
        }
        else
        {
            _snapshot?.ClearRightStickJitterMouseDelta();
            var strength = (float)Math.Clamp(StrengthSlider.Value / 100, 0.01, 1);
            _snapshot?.SetRightStickJitter(x * strength, y * strength);
            _lastMouseDirectionIndex = -1;
        }
    }

    private void StartJitter()
    {
        _snapshot?.SetRightStickJitter(0, 0);
        _snapshot?.ClearRightStickJitterMouseDelta();
        _clock.Restart();
        _lastMouseDirectionIndex = -1;
        _timer.Start();
        JitterStatusText.Text = $"ジッター作動中（{ButtonLabel(SelectedGamepadButton)}をホールド中、{ModeLabel}）。";
    }

    private void StopJitter(string message)
    {
        _timer.Stop();
        _clock.Stop();
        _snapshot?.SetRightStickJitter(0, 0);
        _snapshot?.ClearRightStickJitterMouseDelta();
        _lastMouseDirectionIndex = -1;
        if (JitterStatusText is not null)
        {
            JitterStatusText.Text = message;
        }
    }

    private void UpdateValueLabels()
    {
        if (StrengthValueText is not null)
        {
            StrengthValueText.Text = $"{StrengthSlider.Value:0}%";
        }

        if (SpeedValueText is not null)
        {
            SpeedValueText.Text = $"{SpeedSlider.Value:0} /秒";
        }

        if (StrengthLabel is not null)
        {
            StrengthLabel.Text = SelectedMode == "MouseInput" ? "マウス揺れ量" : "揺れの強さ";
            if (StrengthValueText is not null)
            {
                StrengthValueText.Text = SelectedMode == "MouseInput"
                    ? $"{StrengthSlider.Value / 10:0.0} px"
                    : $"{StrengthSlider.Value:0}%";
            }
        }
    }

    private string ModeLabel => SelectedMode == "MouseInput" ? "マウス入力経由" : "スティック出力";

    private void UpdateModeHelp()
    {
        if (ModeHelpText is null)
        {
            return;
        }

        ModeHelpText.Text = SelectedMode == "MouseInput"
            ? "揺れをマウス移動量として加え、既存の感度・デッドゾーン・レスポンスカーブを通して右スティックへ変換します。揺れ量は最大10 pxです。"
            : "右スティック出力へ直接揺れを加えます。マウス感度・カーブの影響を受けません。";
    }

    private void RaiseSettingsChanged()
    {
        if (!_loadingSettings)
        {
            SettingsChanged?.Invoke(this, EventArgs.Empty);
        }
    }

    private static string ButtonLabel(GamepadTarget target) =>
        AvailableGamepadButtons.FirstOrDefault(item => item.Target == target).Label ?? target.ToString();
}
