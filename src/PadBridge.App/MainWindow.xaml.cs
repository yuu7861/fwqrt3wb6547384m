using System.Collections.ObjectModel;
using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using System.Windows.Interop;
using PadBridge.Core.Engine;
using PadBridge.Core.Installation;
using PadBridge.Core.Input;
using PadBridge.Core.Mapping;
using PadBridge.Core.VirtualPad;
using Aimmy2.Theme;
using CoreMouseButton = PadBridge.Core.Mapping.MouseButton;
using WpfPath = System.Windows.Shapes.Path;

namespace PadBridge.App;

public partial class MainWindow : Window
{
    private readonly string _profilePath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "PadBridge",
        "profile.json");
    private readonly string _presetCatalogPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "PadBridge",
        "presets.json");
    private readonly string _appSettingsPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "PadBridge",
        "app-settings.json");
    private readonly RtStatusOverlayWindow _rtStatusOverlay = new();
    private readonly GeminiApiKeyStore _geminiApiKeyStore;
    private readonly GeminiConfigGenerator _geminiConfigGenerator = new();

    private readonly InputSnapshot _snapshot = new();
    private readonly DispatcherTimer _toggleTimer;
    private MappingProfile _profile = MappingProfile.CreateDefault();
    private ProfilePresetCatalog _presetCatalog = new();
    private PadBridgeAppSettings _appSettings = new();
    private List<string> _geminiApiKeys = new();
    private GeneratedPreset? _pendingGeneratedPreset;
    private CancellationTokenSource? _geminiGenerationCancellation;
    private LowLevelInputCapture? _capture;
    private ConverterEngine? _engine;
    private VigemXbox360Gamepad? _pad;
    private PadBridgeDriverClient _driver = new();
    private HwndSource? _hwndSource;
    private bool _updatingSliders;
    private bool _updatingPresetSelector;
    private bool _driverWarningShown;
    private MouseDeviceInfo? _detectedMouseDevice;
    private int _selectedLayer;
    private bool _driverMotionCaptureEnabled;
    private string? _pendingGeneratedPresetTargetId;
    private DispatcherTimer? _backgroundSettingsSaveTimer;

    // ── Binding editor state ──
    private readonly Dictionary<GamepadTarget, TextBlock> _bindingLabels = new();
    private GamepadTarget? _capturingTarget;
    private Button? _captureButton;
    private bool _capturingLayerTrigger;
    private bool _capturingStopBinding;
    private LayerSwitchBinding? _capturingLayerSwitchBinding;
    private MacroBinding? _capturingMacroTrigger;
    private bool _capturingKeyboardOutputBinding;
    private bool _capturingKeyboardOutputSource = true;
    private int? _pendingKeyboardOutputSource;
    private int? _editingKeyboardOutputSource;
    private MacroBinding? _recordingMacro;
    private readonly Dictionary<int, GamepadTarget> _recordingMacroKeys = new();
    private long? _recordingLastEventTicks;
    private DispatcherTimer? _sequenceSettingsSaveTimer;

    private static readonly string[] LayerColors =
    [
        "#0EA5E9", "#22C55E", "#EF4444", "#EAB308",
        "#A855F7", "#F97316", "#06B6D4", "#EC4899"
    ];

    private static readonly string[] ThemePaletteColors =
    [
        "#F44336", "#E91E63", "#9C27B0", "#673AB7", "#3F51B5", "#2196F3",
        "#03A9F4", "#00BCD4", "#009688", "#4CAF50", "#8BC34A", "#CDDC39",
        "#FFEB3B", "#FFC107", "#FF9800", "#FF5722", "#795548", "#607D8B",
        "#FFCDD2", "#F8BBD0", "#E1BEE7", "#D1C4E9", "#C5CAE9", "#BBDEFB",
        "#B3E5FC", "#B2EBF2", "#B2DFDB", "#C8E6C9", "#DCEDC8", "#F0F4C3",
        "#FFF9C4", "#FFECB3", "#FFE0B2", "#FFCCBC", "#D7CCC8", "#CFD8DC",
        "#FFFFFF", "#B0BEC5", "#78909C", "#455A64", "#263238", "#11151D"
    ];

    private static readonly string[] BackgroundPaletteColors =
    [
        "#0B1020", "#11151D", "#151B25", "#1A2230", "#202A3A", "#263238",
        "#1B263B", "#152238", "#182C36", "#1B2B27", "#2B211F", "#30202A"
    ];

    private static readonly GamepadTarget[] FaceTargets =
    {
        GamepadTarget.ButtonA, GamepadTarget.ButtonB,
        GamepadTarget.ButtonX, GamepadTarget.ButtonY
    };

    private static readonly GamepadTarget[] ShoulderTargets =
    {
        GamepadTarget.LeftShoulder, GamepadTarget.RightShoulder,
        GamepadTarget.LeftTrigger, GamepadTarget.RightTrigger
    };

    private static readonly GamepadTarget[] MacroTargets = Enum.GetValues<GamepadTarget>()
        .Where(target => target is not (GamepadTarget.None or GamepadTarget.LeftStickUp
            or GamepadTarget.LeftStickDown or GamepadTarget.LeftStickLeft or GamepadTarget.LeftStickRight
            or GamepadTarget.RightStickUp or GamepadTarget.RightStickDown
            or GamepadTarget.RightStickLeft or GamepadTarget.RightStickRight))
        .ToArray();

    private static readonly GamepadTarget[] ThumbMenuTargets =
    {
        GamepadTarget.LeftThumb, GamepadTarget.RightThumb,
        GamepadTarget.Start, GamepadTarget.Back, GamepadTarget.Guide
    };

    private static readonly GamepadTarget[] DpadTargets =
    {
        GamepadTarget.DpadUp, GamepadTarget.DpadDown,
        GamepadTarget.DpadLeft, GamepadTarget.DpadRight
    };

    private static readonly GamepadTarget[] LStickTargets =
    {
        GamepadTarget.LeftStickUp, GamepadTarget.LeftStickDown,
        GamepadTarget.LeftStickLeft, GamepadTarget.LeftStickRight
    };

    private static readonly GamepadTarget[] RStickTargets =
    {
        GamepadTarget.RightStickUp, GamepadTarget.RightStickDown,
        GamepadTarget.RightStickLeft, GamepadTarget.RightStickRight
    };

    private static readonly Dictionary<string, BitmapSource> TargetGlyphImages = new();

    public MainWindow()
    {
        InitializeComponent();
        if (!TrigBridge.Shared.Open())
        {
            AppLog.Info("RT外部上書き用の共有メモリを開けませんでした。RT入力は通常通り動作します。");
        }
        ThemeManager.ExcludeWindowFromBackground(this);
        _backgroundSettingsSaveTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(500) };
        _backgroundSettingsSaveTimer.Tick += OnBackgroundSettingsSaveTimerTick;
        try
        {
            _appSettings = PadBridgeAppSettingsStore.LoadOrDefault(_appSettingsPath);
        }
        catch (Exception ex)
        {
            AppLog.Error("アプリ設定の読み込みに失敗したため既定値を使います", ex);
            _appSettings = new PadBridgeAppSettings();
            ThemeColorStatusText.Text = "保存済みの設定を読み込めなかったため、既定のテーマカラーを使用します。";
        }
        RtStatusOverlayEnabledCheckBox.IsChecked = _appSettings.RtStatusOverlayEnabled;
        RightStickSequence.LoadSettings(_appSettings);
        RightStickJitter.LoadSettings(_appSettings);
        RecoilAnalysis.LoadSettings(_appSettings);
        RecoilAnalysis.ConfigureSequenceImport(RightStickSequence);
        RightStickSequence.SettingsChanged += OnRightStickSequenceSettingsChanged;
        RightStickJitter.SettingsChanged += OnRightStickJitterSettingsChanged;
        RecoilAnalysis.SettingsChanged += OnRecoilAnalysisSettingsChanged;
        _sequenceSettingsSaveTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(300) };
        _sequenceSettingsSaveTimer.Tick += OnSequenceSettingsSaveTimerTick;

        if (!TryParseThemeColor(_appSettings.ThemeColorHex, out var themeColor))
        {
            AppLog.Error("保存済みテーマカラーが無効なため既定値を使います");
            _appSettings.ThemeColorHex = "#62D7FF";
            themeColor = Color.FromRgb(0x62, 0xD7, 0xFF);
            ThemeColorStatusText.Text = "保存済みのテーマカラーが無効なため、既定値を使用します。";
        }
        ThemeColorInput.Text = _appSettings.ThemeColorHex;
        ApplyThemeColor(themeColor);
        PopulateThemeColorPalette();
        if (!TryParseThemeColor(_appSettings.BackgroundColorHex, out var backgroundColor))
        {
            AppLog.Error("保存済み背景色が無効なため既定値を使います");
            _appSettings.BackgroundColorHex = "#11151D";
            backgroundColor = Color.FromRgb(0x11, 0x15, 0x1D);
            BackgroundColorStatusText.Text = "保存済みの背景色が無効なため、既定値を使用します。";
        }
        BackgroundColorInput.Text = _appSettings.BackgroundColorHex;
        ApplyBackgroundColor(backgroundColor);
        PopulateBackgroundColorPalette();
        BackgroundBlurSlider.Value = Math.Clamp(_appSettings.BackgroundBlurPercent, 0, 100);
        UpdateBackgroundBlur();
        LoadBackgroundImage();

        _geminiApiKeyStore = new GeminiApiKeyStore(Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "PadBridge",
            "gemini-keys.dat"));
        try
        {
            _presetCatalog = ProfilePresetCatalogStore.LoadOrMigrate(_presetCatalogPath, _profilePath);
            _profile = GetActivePreset().Profile;
        }
        catch (Exception ex)
        {
            AppLog.Error("プリセット一覧の読み込みに失敗したため既定値を使います", ex);
            _profile = MappingProfile.CreateDefault();
            _presetCatalog = new ProfilePresetCatalog();
            AddPreset("Default", _profile, select: true);
        }

        try
        {
            _geminiApiKeys = _geminiApiKeyStore.Load();
        }
        catch (Exception ex)
        {
            AppLog.Error("Gemini APIキーの読み込みに失敗しました", ex);
            GeminiApiKeyStatusText.Text = "保存済みAPIキーを読み込めませんでした。再登録してください。";
        }

        ApplyProfileToSliders();
        RefreshPresetSelector();
        RefreshGeminiApiKeyList();
        RefreshLayerControls();
        PopulateAllBindingPanels();
        CurveEditorControl.CurveChanged += OnCurveChanged;
        _capture = new LowLevelInputCapture(_snapshot, () => _profile);
        RightStickSequence.UiCaptureSuspensionChanged += OnUiCaptureSuspensionChanged;
        _capture.KeyboardInputChanged += (virtualKey, isDown) =>
        {
            AimmyControl.UpdateKeyboardInput(virtualKey, isDown);
            RightStickSequence.HandleKeyboardInput(virtualKey, isDown);
        };
        _capture.MouseButtonInputChanged += (button, down) =>
        {
            var aimmyButton = button switch
            {
                CoreMouseButton.X1 => "XButton1",
                CoreMouseButton.X2 => "XButton2",
                _ => button.ToString()
            };
            AimmyControl.UpdateMouseInput(aimmyButton, down);
        };
        _capture.InputStateCleared += () =>
        {
            AimmyControl.ResetInputBindingState();
            RightStickSequence.StopForConversionShutdown();
            RightStickJitter.StopForConversionShutdown();
        };
        AimmyMovementModeSelector.SelectedIndex = _appSettings.AimmyUsePadBridgeRightStick ? 1 : 0;
        AimmyControl.PadBridgeAimMovementSink = AddAimmyMovement;
        AimmyControl.PadBridgeAimTriggerSink = _snapshot.SetAimTrigger;
        RightStickSequence.ConfigurePlayback(_snapshot, () => _engine?.IsRunning == true);
        RightStickJitter.ConfigurePlayback(_snapshot, () => _engine?.IsRunning == true);
        AimmyControl.UsePadBridgeRightStick = _appSettings.AimmyUsePadBridgeRightStick;
        _snapshot.SetAimMovementEnabled(_appSettings.AimmyUsePadBridgeRightStick);
        _capture.PassThroughInputs = true;
        _capture.MouseDeviceClicked += OnMouseDeviceClicked;
        _capture.LayerSelectionChanged += () => Dispatcher.BeginInvoke(PollLayerDriverMode);
        _capture.StopConnectionRequested += () => Dispatcher.BeginInvoke(StopVirtualPadConnection);

        _toggleTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(16) };
        _toggleTimer.Tick += (_, _) => PollLayerDriverMode();
        _toggleTimer.Start();
        Loaded += (_, _) => CheckDriver();
        SourceInitialized += OnSourceInitialized;

        // Wire capture events
        PreviewKeyDown += OnWindowPreviewKeyDown;
        PreviewKeyUp += OnWindowPreviewKeyUp;
        PreviewMouseDown += OnWindowPreviewMouseDown;
        Activated += (_, _) =>
        {
            if (_capture is not null) _capture.PassThroughInputs = true;
            AimmyControl.ResetInputBindingState();
        };
        Deactivated += (_, _) =>
        {
            if (_recordingMacro is not null)
            {
                StopMacroRecording();
            }

            AimmyControl.ResetInputBindingState();
            _ = Dispatcher.BeginInvoke(() =>
            {
                if (_capture is null || IsActive)
                {
                    return;
                }

                var passThrough = IsCurrentProcessForeground();
                if (!passThrough)
                {
                    TryEnableDriverMotionCaptureBeforeInputCapture();
                }

                _capture.PassThroughInputs = passThrough;
            }, DispatcherPriority.Background);
        };
    }

    private bool TryEnableDriverMotionCaptureBeforeInputCapture()
    {
        if (_capture is null ||
            _engine?.IsRunning != true ||
            !_capture.ActiveLayerCapturesMouseMotion ||
            !_driver.IsAvailable ||
            !_driver.TryGetStatus(out var status) ||
            status.Connected == 0 ||
            !_driver.SetMouseMotionCapture(capture: true))
        {
            return false;
        }

        _driverMotionCaptureEnabled = true;
        _capture.DriverPacketCaptureActive = true;
        return true;
    }

    private void OnUiCaptureSuspensionChanged(bool suspended)
    {
        if (_capture is null)
        {
            return;
        }

        _capture.UiCaptureSuspended = suspended;
        if (!suspended)
        {
            _capture.PassThroughInputs = IsCurrentProcessForeground();
        }
    }

    private static bool IsCurrentProcessForeground()
    {
        var foregroundWindow = GetForegroundWindow();
        if (foregroundWindow == IntPtr.Zero)
        {
            return false;
        }

        _ = GetWindowThreadProcessId(foregroundWindow, out var processId);
        return processId == (uint)Environment.ProcessId;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint GetWindowThreadProcessId(IntPtr windowHandle, out uint processId);

    private void OnAimmyMovementModeChanged(object sender, SelectionChangedEventArgs e)
    {
        if (!IsLoaded || AimmyMovementModeSelector.SelectedIndex < 0)
        {
            return;
        }

        var usePadBridgeRightStick = AimmyMovementModeSelector.SelectedIndex == 1;
        AimmyControl.UsePadBridgeRightStick = usePadBridgeRightStick;
        _snapshot.SetAimMovementEnabled(usePadBridgeRightStick);
        _appSettings.AimmyUsePadBridgeRightStick = usePadBridgeRightStick;

        try
        {
            PadBridgeAppSettingsStore.Save(_appSettingsPath, _appSettings);
            StatusText.Text = usePadBridgeRightStick
                ? "Aimmyの照準移動を変換中の右スティックへ出力します。"
                : "Aimmyの照準移動を従来のマウス出力に戻しました。";
        }
        catch (Exception ex)
        {
            AppLog.Error("Aimmyの移動出力設定を保存できませんでした", ex);
            StatusText.Text = "Aimmyの移動出力設定を保存できませんでした。";
        }
    }

    private void AddAimmyMovement(int dx, int dy)
    {
        if (_engine?.IsRunning == true && _capture?.PassThroughInputs == false)
        {
            _snapshot.AddAimMovement(dx, dy);
        }
    }

    private void OnStickDeadzoneLostFocus(object sender, RoutedEventArgs e) =>
        CommitStickDeadzoneInput();

    private void OnStickDeadzoneKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter)
        {
            return;
        }

        CommitStickDeadzoneInput();
        Keyboard.ClearFocus();
        e.Handled = true;
    }

    private void CommitStickDeadzoneInput()
    {
        if (!IsLoaded || _updatingSliders)
        {
            return;
        }

        var text = StickDeadzoneTextBox.Text.Trim();
        var parsed = float.TryParse(
            text,
            System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture,
            out var deadzone) ||
            float.TryParse(
                text,
                System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.CurrentCulture,
                out deadzone);
        if (!parsed || !float.IsFinite(deadzone) || deadzone is < 0 or > 0.95f)
        {
            StickDeadzoneTextBox.Text = FormatDeadzone(GetSelectedStickSettings().Deadzone);
            StatusText.Text = "右スティックのデッドゾーンは0～0.95の数値で入力してください。";
            return;
        }

        GetSelectedStickSettings().Deadzone = deadzone;
        StickDeadzoneTextBox.Text = FormatDeadzone(deadzone);
    }

    private static string FormatDeadzone(float deadzone) =>
        deadzone.ToString("0.########", System.Globalization.CultureInfo.InvariantCulture);

    private void OnRightStickKeyStrengthChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (!IsLoaded || _updatingSliders) return;
        GetSelectedStickSettings().DigitalDirectionStrengthPercent = (float)RightStickKeyStrengthSlider.Value;
        UpdateSliderLabels();
    }

    private void OnStickCheckChanged(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded || _updatingSliders) return;
        var settings = GetSelectedStickSettings();
        settings.InvertX = InvertXCheck.IsChecked == true;
        settings.InvertY = InvertYCheck.IsChecked == true;
        settings.SwapAxes = SwapAxesCheck.IsChecked == true;
    }

    private void OnLayerModeChanged(object sender, SelectionChangedEventArgs e)
    {
        if (!IsLoaded || _updatingSliders ||
            sender is not ComboBox { Tag: LayerSwitchBinding binding, SelectedItem: ComboBoxItem item })
        {
            return;
        }

        binding.Mode = Enum.TryParse<ShiftMode>(item.Tag?.ToString(), out var mode) ? mode : ShiftMode.Hold;
        if (_engine is not null) _engine.Profile = _profile;
    }

    private void OnLayerColorChanged(object sender, SelectionChangedEventArgs e)
    {
        if (!IsLoaded || _updatingSliders || LayerColorCombo.SelectedItem is not ComboBoxItem item ||
            item.Tag is not string color)
        {
            return;
        }

        if (_selectedLayer == 0)
        {
            _profile.BaseLayerColorHex = color;
        }
        else if (_selectedLayer <= _profile.Layers.Count)
        {
            _profile.Layers[_selectedLayer - 1].ColorHex = color;
        }

        RefreshLayerControls();
    }

    private void OnMouseToRightStickChanged(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded || _updatingSliders)
        {
            return;
        }

        var enabled = MouseToRightStickCheck.IsChecked == true;
        if (_selectedLayer == 0 || _selectedLayer > _profile.Layers.Count)
        {
            _profile.MouseToRightStick = enabled;
        }
        else
        {
            _profile.Layers[_selectedLayer - 1].MouseToRightStick = enabled;
        }

        if (_engine is not null) _engine.Profile = _profile;
    }

    private void OnAddLayerClick(object sender, RoutedEventArgs e)
    {
        if (_profile.Layers.Count >= 8)
        {
            StatusText.Text = "レイヤーは最大8個までです";
            return;
        }

        var index = _profile.Layers.Count;
        _profile.Layers.Add(new MappingLayer
        {
            Name = $"Layer {index + 1}",
            ColorHex = LayerColors[index % LayerColors.Length],
            MouseToRightStick = false
        });
        _selectedLayer = index + 1;
        RefreshLayerControls();
        if (_engine is not null) _engine.Profile = _profile;
    }

    private StickSettings GetSelectedStickSettings()
    {
        if (_selectedLayer == 0 || _profile.Layers.Count < _selectedLayer)
        {
            return _profile.RightStick;
        }

        return _profile.Layers[_selectedLayer - 1].RightStick;
    }

    private void RefreshLayerControls()
    {
        _updatingSliders = true;
        _selectedLayer = Math.Clamp(_selectedLayer, 0, _profile.Layers.Count);
        LayerSelectorPanel.Children.Clear();
        AddLayerSelectorButton("基本レイヤー", _profile.BaseLayerColorHex, 0);
        for (var index = 0; index < _profile.Layers.Count; index++)
        {
            var layer = _profile.Layers[index];
            AddLayerSelectorButton(layer.Name, layer.ColorHex, index + 1);
        }
        _updatingSliders = false;
        ApplySelectedLayerControls();
        RefreshAllBindings();
        RefreshGlobalStopBinding();
        RefreshLayerSwitchAssignment();
        RefreshMacroPanel();
        RefreshKeyboardOutputBindings();
        UpdateRuntimeLayerIndicator();
    }

    private void AddLayerSelectorButton(string name, string colorHex, int layerIndex)
    {
        var color = (Color)System.Windows.Media.ColorConverter.ConvertFromString(colorHex);
        var content = new StackPanel { Orientation = Orientation.Horizontal };
        content.Children.Add(new Border
        {
            Width = 12,
            Height = 12,
            CornerRadius = new CornerRadius(6),
            Background = new SolidColorBrush(color),
            Margin = new Thickness(0, 0, 8, 0),
            VerticalAlignment = VerticalAlignment.Center
        });
        content.Children.Add(new TextBlock
        {
            Text = layerIndex == _selectedLayer ? $"{name}  •" : name,
            Margin = new Thickness(0),
            FontWeight = layerIndex == _selectedLayer ? FontWeights.SemiBold : FontWeights.Normal
        });
        var button = new Button
        {
            Content = content,
            Tag = layerIndex,
            Padding = new Thickness(12, 7, 12, 7),
            Margin = new Thickness(0, 0, 8, 6),
            Background = new SolidColorBrush(Color.FromArgb(
                layerIndex == _selectedLayer ? (byte)0x44 : (byte)0x18,
                color.R, color.G, color.B)),
            BorderBrush = new SolidColorBrush(color),
            BorderThickness = new Thickness(layerIndex == _selectedLayer ? 2 : 1),
            MinWidth = 120
        };
        button.Click += (_, _) =>
        {
            if (_selectedLayer != layerIndex && _recordingMacro is not null)
            {
                StopMacroRecording();
            }

            _selectedLayer = layerIndex;
            RefreshLayerControls();
        };
        LayerSelectorPanel.Children.Add(button);
    }

    private void ApplySelectedLayerControls()
    {
        _updatingSliders = true;
        var settings = GetSelectedStickSettings();
        StickDeadzoneTextBox.Text = FormatDeadzone(settings.Deadzone);
        RightStickKeyStrengthSlider.Value = settings.DigitalDirectionStrengthPercent;
        InvertXCheck.IsChecked = settings.InvertX;
        InvertYCheck.IsChecked = settings.InvertY;
        SwapAxesCheck.IsChecked = settings.SwapAxes;
        CurveEditorControl.SetCurve(settings.Curve);
        MouseToRightStickCheck.IsChecked = _selectedLayer == 0 || _selectedLayer > _profile.Layers.Count
            ? _profile.MouseToRightStick
            : _profile.Layers[_selectedLayer - 1].MouseToRightStick;
        var selectedColor = _selectedLayer == 0
            ? _profile.BaseLayerColorHex
            : _profile.Layers[_selectedLayer - 1].ColorHex;
        LayerColorCombo.SelectedIndex = 0;
        for (var index = 0; index < LayerColorCombo.Items.Count; index++)
        {
            if (LayerColorCombo.Items[index] is ComboBoxItem item &&
                string.Equals(item.Tag?.ToString(), selectedColor, StringComparison.OrdinalIgnoreCase))
            {
                LayerColorCombo.SelectedIndex = index;
                break;
            }
        }
        _updatingSliders = false;
        UpdateSliderLabels();
        RefreshLayerSelectorSelection();
    }

    private void RefreshLayerSwitchAssignment()
    {
        LayerSwitchPanel.Children.Clear();
        foreach (var binding in GetSelectedSwitchBindings())
        {
            LayerSwitchPanel.Children.Add(CreateLayerSwitchRow(binding));
        }

        var addBindingButton = new Button
        {
            Content = "＋ 切替割り当てを追加",
            HorizontalAlignment = HorizontalAlignment.Left,
            Margin = new Thickness(0, 0, 0, 8)
        };
        addBindingButton.Click += (_, _) =>
        {
            var destination = _selectedLayer < _profile.Layers.Count ? _selectedLayer + 1 : 0;
            GetSelectedSwitchBindings().Add(new LayerSwitchBinding
            {
                TargetLayerIndex = destination,
                Mode = ShiftMode.Hold
            });
            RefreshLayerSwitchAssignment();
        };
        LayerSwitchPanel.Children.Add(addBindingButton);
    }

    private void RefreshGlobalStopBinding()
    {
        GlobalStopBindingPanel.Children.Clear();
        var binding = _profile.GlobalStopBinding;
        var inputLabel = new TextBlock
        {
            Text = !binding.InputAssigned
                ? "未設定"
                : binding.Kind == ShiftTriggerKind.Keyboard
                    ? KeyNameHelper.VirtualKeyToName(binding.VirtualKey)
                    : KeyNameHelper.MouseButtonToName(binding.MouseButton),
            Foreground = new SolidColorBrush(Color.FromRgb(0xC4, 0xCF, 0xDD)),
            VerticalAlignment = VerticalAlignment.Center,
            MinWidth = 120
        };
        var assignButton = new Button
        {
            Content = "＋ 停止入力を設定",
            Style = (Style)FindResource("BindBtn"),
            ToolTip = "全レイヤー共通で仮想パッドの接続と変換を停止する入力"
        };
        assignButton.Click += (_, _) =>
        {
            StopCapture();
            _capturingStopBinding = true;
            _captureButton = assignButton;
            assignButton.Opacity = 0.55;
            StatusText.Text = "全レイヤー共通の停止に使うキーまたはマウスボタンを入力してください。Escでキャンセル。";
        };

        var clearButton = new Button
        {
            Content = "×",
            Style = (Style)FindResource("BindBtn"),
            MinWidth = 30,
            ToolTip = "共通停止入力を解除"
        };
        clearButton.Click += (_, _) =>
        {
            binding.InputAssigned = false;
            if (_engine is not null) _engine.Profile = _profile;
            RefreshGlobalStopBinding();
        };

        var row = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 8) };
        row.Children.Add(inputLabel);
        row.Children.Add(assignButton);
        row.Children.Add(clearButton);
        GlobalStopBindingPanel.Children.Add(row);
    }

    private UIElement CreateLayerSwitchRow(LayerSwitchBinding binding)
    {
        var targetName = binding.InputAssigned
            ? binding.Kind == ShiftTriggerKind.Keyboard
                ? KeyNameHelper.VirtualKeyToName(binding.VirtualKey)
                : KeyNameHelper.MouseButtonToName(binding.MouseButton)
            : "入力を設定";
        var targetButton = new Button
        {
            Content = new TextBlock
            {
                Text = "⇄",
                FontSize = 22,
                FontWeight = FontWeights.SemiBold,
                Foreground = new SolidColorBrush(GetLayerColor(_selectedLayer))
            },
            Style = (Style)FindResource("TargetGlyphButton"),
            ToolTip = "この入力で移動先レイヤーへ切り替え"
        };
        var bindingLabel = new TextBlock
        {
            Text = targetName,
            Foreground = new SolidColorBrush(Color.FromRgb(0xC4, 0xCF, 0xDD)),
            Margin = new Thickness(0, 0, 8, 0),
            VerticalAlignment = VerticalAlignment.Center
        };
        var destinationCombo = new ComboBox
        {
            Width = 184,
            Margin = new Thickness(3, 1, 3, 1),
            VerticalAlignment = VerticalAlignment.Center,
            Tag = binding
        };
        destinationCombo.Items.Add(new ComboBoxItem { Content = "基本レイヤー", Tag = 0 });
        foreach (var layer in _profile.Layers)
        {
            destinationCombo.Items.Add(new ComboBoxItem { Content = layer.Name, Tag = destinationCombo.Items.Count });
        }
        destinationCombo.SelectedIndex = Math.Clamp(binding.TargetLayerIndex, 0, destinationCombo.Items.Count - 1);
        destinationCombo.SelectionChanged += (_, _) =>
        {
            if (!_updatingSliders && destinationCombo.SelectedItem is ComboBoxItem item &&
                item.Tag is int targetLayerIndex)
            {
                binding.TargetLayerIndex = targetLayerIndex;
                if (_engine is not null) _engine.Profile = _profile;
            }
        };

        var modeCombo = new ComboBox
        {
            Width = 104,
            Margin = new Thickness(3, 1, 3, 1),
            VerticalAlignment = VerticalAlignment.Center,
            Tag = binding
        };
        modeCombo.Items.Add(new ComboBoxItem { Content = "ホールド", Tag = "Hold" });
        modeCombo.Items.Add(new ComboBoxItem { Content = "トグル", Tag = "Toggle" });
        modeCombo.Items.Add(new ComboBoxItem { Content = "一方通行", Tag = "OneWay" });
        modeCombo.SelectedIndex = modeCombo.Items
            .Cast<ComboBoxItem>()
            .Select((item, index) => (item, index))
            .First(pair => string.Equals(pair.item.Tag?.ToString(), binding.Mode.ToString(), StringComparison.Ordinal))
            .index;
        modeCombo.ToolTip = "ホールド: 押している間だけ切替。トグル: 押すたびに元へ戻る。一方通行: 押したら移動先に固定。";
        modeCombo.SelectionChanged += OnLayerModeChanged;

        var addButton = new Button
        {
            Content = "+",
            Style = (Style)FindResource("BindBtn"),
            MinWidth = 30,
            ToolTip = "切替キーまたはマウスボタンを割り当て"
        };
        addButton.Click += (_, _) =>
        {
            StopCapture();
            _capturingLayerTrigger = true;
            _capturingLayerSwitchBinding = binding;
            _captureButton = addButton;
            addButton.Opacity = 0.55;
            StatusText.Text = "レイヤー切替に使うキーまたはマウスボタンを入力してください。Escでキャンセル。";
        };

        var removeButton = new Button
        {
            Content = "×",
            Style = (Style)FindResource("BindBtn"),
            MinWidth = 30,
            ToolTip = "この切替割り当てを削除"
        };
        removeButton.Click += (_, _) =>
        {
            GetSelectedSwitchBindings().Remove(binding);
            if (_engine is not null) _engine.Profile = _profile;
            RefreshLayerSwitchAssignment();
        };

        var row = new Grid { Margin = new Thickness(0, 1, 0, 8) };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(bindingLabel, 1);
        Grid.SetColumn(destinationCombo, 2);
        Grid.SetColumn(modeCombo, 3);
        Grid.SetColumn(addButton, 4);
        Grid.SetColumn(removeButton, 5);
        row.Children.Add(targetButton);
        row.Children.Add(bindingLabel);
        row.Children.Add(destinationCombo);
        row.Children.Add(modeCombo);
        row.Children.Add(addButton);
        row.Children.Add(removeButton);
        return row;
    }

    private List<LayerSwitchBinding> GetSelectedSwitchBindings() =>
        _selectedLayer == 0
            ? _profile.BaseLayerSwitchBindings
            : _profile.Layers[_selectedLayer - 1].SwitchBindings;

    private Color GetLayerColor(int layerIndex)
    {
        var colorHex = layerIndex == 0
            ? _profile.BaseLayerColorHex
            : _profile.Layers[layerIndex - 1].ColorHex;
        return (Color)System.Windows.Media.ColorConverter.ConvertFromString(colorHex);
    }

    private void UpdateRuntimeLayerIndicator()
    {
        if (_engine?.IsRunning != true || _capture?.PassThroughInputs != false)
        {
            RuntimeLayerIndicator.Text = "待機中 — ゲーム操作中にレイヤーが表示されます";
            RuntimeLayerColor.Fill = new SolidColorBrush(Color.FromRgb(0x64, 0x74, 0x8B));
            return;
        }

        var activeLayerIndex = _capture.ActiveLayerIndex;
        var activeLayer = activeLayerIndex >= 0 && activeLayerIndex < _profile.Layers.Count
            ? _profile.Layers[activeLayerIndex]
            : null;
        var name = activeLayer?.Name ?? "基本レイヤー";
        var colorHex = activeLayer?.ColorHex ?? _profile.BaseLayerColorHex;
        var color = (Color)System.Windows.Media.ColorConverter.ConvertFromString(colorHex);
        RuntimeLayerIndicator.Text = $"現在のレイヤー: {name}";
        RuntimeLayerColor.Fill = new SolidColorBrush(color);
    }

    private void RefreshLayerSelectorSelection()
    {
        foreach (var child in LayerSelectorPanel.Children)
        {
            if (child is Button button && button.Tag is int layerIndex)
            {
                var layer = layerIndex == 0 ? null : _profile.Layers[layerIndex - 1];
                var colorHex = layer?.ColorHex ?? _profile.BaseLayerColorHex;
                var color = (Color)System.Windows.Media.ColorConverter.ConvertFromString(colorHex);
                button.Background = new SolidColorBrush(Color.FromArgb(
                    layerIndex == _selectedLayer ? (byte)0x44 : (byte)0x18,
                    color.R, color.G, color.B));
                button.BorderThickness = new Thickness(layerIndex == _selectedLayer ? 2 : 1);
                if (button.Content is StackPanel content && content.Children.Count > 1 &&
                    content.Children[1] is TextBlock label)
                {
                    var name = layer?.Name ?? "基本レイヤー";
                    label.Text = layerIndex == _selectedLayer ? $"{name}  •" : name;
                    label.FontWeight = layerIndex == _selectedLayer ? FontWeights.SemiBold : FontWeights.Normal;
                }
            }
        }
    }

    private void OnDetectMouseClick(object sender, RoutedEventArgs e)
    {
        if (_capture is null)
        {
            return;
        }

        _detectedMouseDevice = null;
        _capture.DeviceDetectionMode = true;
        DeviceStatusText.Text = "マウスをクリックしてください（検出中…）";
        StatusText.Text = "クリックしたマウスデバイスのHWIDを取得しています。";
    }

    private void OnMouseDeviceClicked(MouseDeviceInfo device)
    {
        Dispatcher.Invoke(() =>
        {
            if (_capture is not null)
            {
                _capture.DeviceDetectionMode = false;
            }

            _detectedMouseDevice = device;
            DeviceStatusText.Text = $"検出デバイス: {device.HardwareId ?? "HWID取得不可"}\n{device.DevicePath}";
            StatusText.Text = "マウスデバイスを検出しました。INFの対象HWIDと一致するか確認してください。";
            AppLog.Info($"マウスデバイスを検出: {device.DevicePath}, HWID={device.HardwareId}");
        });
    }

    private void OnCopyDeviceLogClick(object sender, RoutedEventArgs e)
    {
        var device = _detectedMouseDevice;
        var text = device is null
            ? $"Status: {StatusText.Text}\nDevice: {DeviceStatusText.Text}"
            : $"HWID: {device.HardwareId ?? "取得不可"}\nDevicePath: {device.DevicePath}\nStatus: {StatusText.Text}";

        try
        {
            Clipboard.SetText(text);
            StatusText.Text = "検出情報をクリップボードにコピーしました。";
        }
        catch (Exception ex)
        {
            AppLog.Error("検出情報のコピーに失敗しました", ex);
            StatusText.Text = "クリップボードへのコピーに失敗しました。";
        }
    }

    private async void OnInstallDriverClick(object sender, RoutedEventArgs e)
    {
        var infPath = PadBridgeDriverInstaller.FindInf();
        if (infPath is null)
        {
            ShowDriverMissing("ドライバーINFが見つかりません。ドライバーパッケージをアプリの近くに配置してください。", showDialogOnce: false);
            return;
        }

        if (_detectedMouseDevice?.HardwareId is { } hardwareId
            && !PadBridgeDriverInstaller.InfContainsHardwareId(infPath, hardwareId))
        {
            MessageBox.Show(
                $"検出したHWID ({hardwareId}) は、この署名済みドライバーパッケージの対象外です。\n"
                + "INFを実行時に変更すると署名が無効になるため、インストールを中止します。\n"
                + "このHWIDを含めてビルド・署名したパッケージを用意してください。",
                "PadBridge ドライバー", MessageBoxButton.OK, MessageBoxImage.Warning);
            StatusText.Text = "対象外HWIDのためインストールを中止しました。対応HWIDを含むパッケージをビルドしてください。";
            return;
        }

        InstallDriverButton.IsEnabled = false;
        UninstallDriverButton.IsEnabled = false;
        StatusText.Text = "ドライバーを管理者権限でインストールしています…";
        var result = await PadBridgeDriverInstaller.InstallAsync(infPath);
        InstallDriverButton.IsEnabled = true;
        UninstallDriverButton.IsEnabled = true;
        StatusText.Text = result.Message;
        AppLog.Info($"ドライバー導入結果: success={result.Succeeded}, exitCode={result.ExitCode}, inf={infPath}");
        if (!result.Succeeded)
        {
            MessageBox.Show(result.Message, "PadBridge ドライバー", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    private async void OnUninstallDriverClick(object sender, RoutedEventArgs e)
    {
        InstallDriverButton.IsEnabled = false;
        UninstallDriverButton.IsEnabled = false;
        StatusText.Text = "インストール済みのPadBridgeドライバーを確認しています…";
        var query = await PadBridgeDriverInstaller.FindInstalledPackagesAsync();
        if (!query.Succeeded)
        {
            InstallDriverButton.IsEnabled = true;
            UninstallDriverButton.IsEnabled = true;
            StatusText.Text = query.Message;
            MessageBox.Show(query.Message, "PadBridge ドライバー", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        if (query.PublishedNames.Count == 0)
        {
            InstallDriverButton.IsEnabled = true;
            UninstallDriverButton.IsEnabled = true;
            StatusText.Text = query.Message;
            MessageBox.Show(query.Message, "PadBridge ドライバー", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }

        var packageList = string.Join(", ", query.PublishedNames);
        var confirmation = MessageBox.Show(
            $"次のPadBridgeマウスドライバーパッケージをアンインストールします。\n{packageList}\n\n"
            + "対象デバイスからドライバーを外します。続行しますか？",
            "PadBridge ドライバーのアンインストール",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning);
        if (confirmation != MessageBoxResult.Yes)
        {
            InstallDriverButton.IsEnabled = true;
            UninstallDriverButton.IsEnabled = true;
            StatusText.Text = "ドライバーのアンインストールをキャンセルしました。";
            return;
        }

        StatusText.Text = "ドライバーを管理者権限でアンインストールしています…";
        _driver.SetMode(capture: false);
        _driverMotionCaptureEnabled = false;
        var result = await PadBridgeDriverInstaller.UninstallAsync(query.PublishedNames);
        InstallDriverButton.IsEnabled = true;
        UninstallDriverButton.IsEnabled = true;
        StatusText.Text = result.Message;
        AppLog.Info(
            $"ドライバー削除結果: success={result.Succeeded}, exitCode={result.ExitCode}, packages={packageList}");
        if (!result.Succeeded)
        {
            MessageBox.Show(result.Message, "PadBridge ドライバー", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    // ════════════════════════════════════════════════════════════════
    //  Driver check & virtual pad connect
    // ════════════════════════════════════════════════════════════════

    private void CheckDriver()
    {
        try
        {
            if (VigemXbox360Gamepad.TryProbeDriver(out var error))
            {
                StatusText.Text = "ViGEmBus を検出済み。仮想パッドを接続してください。";
                AppLog.Info("ViGEmBus を検出した");
                return;
            }

            ShowDriverMissing(error, showDialogOnce: true);
        }
        catch (Exception ex)
        {
            ShowDriverMissing(VigemXbox360Gamepad.FormatDriverError(ex), ex, showDialogOnce: true);
        }
    }

    private void OnConnectClick(object sender, RoutedEventArgs e)
    {
        if (_engine?.IsRunning == true || _pad?.IsConnected == true)
        {
            StopVirtualPadConnection();
            return;
        }

        try
        {
            var capture = _capture ?? throw new InvalidOperationException("入力キャプチャが初期化されていません。");
            _pad?.Dispose();
            _pad = new VigemXbox360Gamepad();
            if (!_pad.TryConnect(out var error))
            {
                ShowDriverMissing(error, showDialogOnce: false);
                _pad.Dispose();
                _pad = null;
                return;
            }

            _engine?.Dispose();
            _engine = new ConverterEngine(_snapshot, _pad, _profile, PollDriverInput);
            _engine.Preview += OnPreview;
            _engine.MappedButtonChanged += RightStickSequence.HandleMappedButtonInput;
            _engine.MappedButtonChanged += RightStickJitter.HandleMappedButtonInput;
            capture.Start();
            _driver.SetMode(capture: false);
            _driverMotionCaptureEnabled = false;
            capture.DriverPacketCaptureActive = false;
            _engine.Start();
            if (_appSettings.RtStatusOverlayEnabled)
            {
                _rtStatusOverlay.ShowOverlay();
            }
            UpdateConnectionButtonState(connected: true);
            StatusText.Text = "仮想 Xbox 360 コントローラーを接続しました。選択中レイヤーの割り当てが自動変換されます。";
            AppLog.Info("仮想パッドを接続した");
        }
        catch (Exception ex)
        {
            UpdateConnectionButtonState(connected: false);
            ShowDriverMissing(VigemXbox360Gamepad.FormatDriverError(ex), ex, showDialogOnce: false);
        }
    }

    private void StopVirtualPadConnection()
    {
        _rtStatusOverlay.Hide();
        RightStickSequence.StopForConversionShutdown();
        RightStickJitter.StopForConversionShutdown();
        if (_engine is null && _pad is null)
        {
            return;
        }

        if (_capture is not null)
        {
            _capture.PassThroughInputs = true;
        }

        _snapshot.SetAimTrigger(false);
        AimmyControl.ResetInputBindingState();
        _driver.SetMode(capture: false);
        _driverMotionCaptureEnabled = false;
        if (_capture is not null)
        {
            _capture.DriverPacketCaptureActive = false;
            _capture.Stop();
        }

        _engine?.Dispose();
        _engine = null;
        _pad = null;
        UpdateConnectionButtonState(connected: false);
        StatusText.Text = "仮想パッドの接続を解除し、変換を停止しました。";
        AppLog.Info("仮想パッドの接続を停止した");
    }

    private void OnRtStatusOverlaySettingChanged(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded)
        {
            return;
        }

        var enabled = RtStatusOverlayEnabledCheckBox.IsChecked == true;
        _appSettings.RtStatusOverlayEnabled = enabled;
        if (_engine?.IsRunning == true)
        {
            if (enabled)
            {
                _rtStatusOverlay.ShowOverlay();
            }
            else
            {
                _rtStatusOverlay.Hide();
            }
        }

        try
        {
            PadBridgeAppSettingsStore.Save(_appSettingsPath, _appSettings);
        }
        catch (Exception ex)
        {
            AppLog.Error("RT状態オーバーレイ設定を保存できませんでした", ex);
            StatusText.Text = "RT状態オーバーレイ設定を保存できませんでした。";
        }
    }

    private void UpdateConnectionButtonState(bool connected)
    {
        ConnectButton.Content = connected ? "接続中" : "仮想パッドを接続";
        ConnectButton.Style = (Style)FindResource(connected ? "DangerButton" : "PrimaryButton");
    }

    private DriverInputDiagnostics PollDriverInput()
    {
        var succeeded = _driver.TryDrainPackets(_snapshot, out var packetCount);
        _driver.TryGetStatus(out var status);
        return new DriverInputDiagnostics(
            packetCount,
            succeeded,
            status.Connected,
            status.PacketTotal,
            status.PacketDropped,
            status.AutoPassthrough,
            status.CallbackTotal);
    }

    private void ShowDriverMissing(string? message, Exception? exception = null, bool showDialogOnce = false)
    {
        var text = string.IsNullOrWhiteSpace(message)
            ? "ViGEmBusが見つかりません"
            : message;
        StatusText.Text = text;
        AppLog.Error(text, exception);
        if (showDialogOnce)
        {
            if (_driverWarningShown)
            {
                return;
            }

            _driverWarningShown = true;
        }

        MessageBox.Show(
            $"{text}\n\nアプリは起動したままです。ドライバ導入後に「仮想パッドを接続」を押してください。\nログ: {AppLog.LogFilePath}",
            "PadBridge",
            MessageBoxButton.OK,
            MessageBoxImage.Warning);
    }

    // ════════════════════════════════════════════════════════════════
    //  Conversion start / stop / toggle
    // ════════════════════════════════════════════════════════════════

    private void PollLayerDriverMode()
    {
        UpdateRuntimeLayerIndicator();
        if (_capture is null)
        {
            return;
        }

        var wantsMotionCapture = _engine?.IsRunning == true
            && !_capture.PassThroughInputs
            && _capture.ActiveLayerCapturesMouseMotion;
        if (wantsMotionCapture == _driverMotionCaptureEnabled)
        {
            return;
        }

        if (!wantsMotionCapture)
        {
            _driver.SetMode(capture: false);
            _driverMotionCaptureEnabled = false;
            _capture.DriverPacketCaptureActive = false;
            return;
        }

        if (_driver.IsAvailable
            && _driver.TryGetStatus(out var status)
            && status.Connected != 0
            && _driver.SetMouseMotionCapture(capture: true))
        {
            _driverMotionCaptureEnabled = true;
            _capture.DriverPacketCaptureActive = true;
            return;
        }

        _driver.SetMode(capture: false);
        _driverMotionCaptureEnabled = false;
        _capture.DriverPacketCaptureActive = false;
    }

    // ════════════════════════════════════════════════════════════════
    //  Live preview
    // ════════════════════════════════════════════════════════════════

    private void OnPreview(GamepadState state, double hz, TrigBridgeStatus triggerStatus)
    {
        AimmyControl.UpdateGamepadInput("A", state.A);
        AimmyControl.UpdateGamepadInput("B", state.B);
        AimmyControl.UpdateGamepadInput("X", state.X);
        AimmyControl.UpdateGamepadInput("Y", state.Y);
        AimmyControl.UpdateGamepadInput("LB", state.LeftShoulder);
        AimmyControl.UpdateGamepadInput("RB", state.RightShoulder);
        AimmyControl.UpdateGamepadInput("LT", state.LeftTrigger > 0f);
        AimmyControl.UpdateGamepadInput("RT", state.RightTrigger > 0f);
        AimmyControl.UpdateGamepadInput("L3", state.LeftThumb);
        AimmyControl.UpdateGamepadInput("R3", state.RightThumb);
        AimmyControl.UpdateGamepadInput("Start", state.Start);
        AimmyControl.UpdateGamepadInput("Back", state.Back);
        AimmyControl.UpdateGamepadInput("Guide", state.Guide);
        AimmyControl.UpdateGamepadInput("DpadUp", state.DpadUp);
        AimmyControl.UpdateGamepadInput("DpadDown", state.DpadDown);
        AimmyControl.UpdateGamepadInput("DpadLeft", state.DpadLeft);
        AimmyControl.UpdateGamepadInput("DpadRight", state.DpadRight);

        Dispatcher.BeginInvoke(() =>
        {
            HzText.Text = $"ポーリング: {hz:0} Hz";
            RtOutputStateText.Text = triggerStatus.OutputRt > 30 ? "撃つ" : "撃たない";
            RtOutputStateText.Foreground = triggerStatus.OutputRt > 30 ? Brushes.LightGreen : Brushes.LightGray;
            RtMappedInputText.Text =
                $"変換後RT入力: {triggerStatus.InputRt / 255f:P0} ({triggerStatus.InputRt}/255)";
            RtInstructionText.Text = $"共有指示: {GetRtInstructionText(triggerStatus)}";
            RtBridgeHealthText.Text = $"共有メモリ: {GetRtBridgeHealthText(triggerStatus)}";
            RtOverrideText.Text = $"RT上書き: {(triggerStatus.Overridden ? "適用中" : "素通し")}";
            _rtStatusOverlay.UpdateStatus(triggerStatus);
            LeftXBar.Value = state.LeftX;
            LeftYBar.Value = state.LeftY;
            RightXBar.Value = state.RightX;
            RightYBar.Value = state.RightY;
            var pressed = new List<string>();
            if (state.A) pressed.Add("A");
            if (state.B) pressed.Add("B");
            if (state.X) pressed.Add("X");
            if (state.Y) pressed.Add("Y");
            if (state.LeftShoulder) pressed.Add("LB");
            if (state.RightShoulder) pressed.Add("RB");
            if (state.LeftTrigger > 0f) pressed.Add("LT");
            if (state.RightTrigger > 0f) pressed.Add("RT");
            if (state.Start) pressed.Add("Start");
            if (state.Back) pressed.Add("Back");
            ButtonsText.Text = "ボタン: " + (pressed.Count == 0 ? "なし" : string.Join(" ", pressed));
        });
    }

    private static string GetRtInstructionText(TrigBridgeStatus status)
    {
        if (!status.MappingOpen || !status.Alive || !status.MagicValid || !status.Enabled)
        {
            return "有効な指示なし";
        }

        return status.Want switch
        {
            0 => "未関与（素通し）",
            1 => "押せ",
            2 => "解放",
            _ => $"不明な値 {status.Want}（解放扱い）"
        };
    }

    private static string GetRtBridgeHealthText(TrigBridgeStatus status)
    {
        if (!status.MappingOpen)
        {
            return "未接続 / 読み取り不可";
        }

        if (!status.Alive)
        {
            return "Seq更新停止（300ms超）";
        }

        if (!status.MagicValid)
        {
            return "Magic不一致";
        }

        return status.Enabled ? "接続・有効" : "接続中・無効";
    }

    // ════════════════════════════════════════════════════════════════
    //  Settings sliders
    // ════════════════════════════════════════════════════════════════

    private void OnSettingChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (!IsLoaded || _updatingSliders)
        {
            return;
        }

        _profile = ReadProfileFromSliders();
        if (_engine is not null)
        {
            _engine.Profile = _profile;
        }

        UpdateSliderLabels();
    }

    private void ApplyProfileToSliders()
    {
        _updatingSliders = true;
        SensitivitySlider.Value = _profile.MouseSensitivity;
        DeadzoneSlider.Value = _profile.AntiDeadzone;
        AimAssistMinimumStickSlider.Value = _profile.AimAssistMinimumStick;
        SmoothSlider.Value = _profile.MouseSmoothingSeconds;
        RampSlider.Value = _profile.WasdRampSeconds;
        var sab = _profile.Sab ??= new();
        SabEnabledCheck.IsChecked = sab.Enabled;
        SabSettingsPanel.IsEnabled = sab.Enabled;
        SabLeftStickSlider.Value = sab.LeftStickStrengthPercent;
        SabRightStickSlider.Value = sab.RightStickStrengthPercent;
        SabLeftTriggerSlider.Value = sab.LeftTriggerStrengthPercent;
        SabRightTriggerSlider.Value = sab.RightTriggerStrengthPercent;
        SabRampSlider.Value = sab.RampSeconds;
        UpdateSabPresetSelection();
        _updatingSliders = false;
        UpdateSliderLabels();
    }

    private MappingProfile ReadProfileFromSliders()
    {
        _profile.MouseSensitivity = (float)SensitivitySlider.Value;
        _profile.AntiDeadzone = (float)DeadzoneSlider.Value;
        _profile.AimAssistMinimumStick = (float)AimAssistMinimumStickSlider.Value;
        _profile.MouseSmoothingSeconds = (float)SmoothSlider.Value;
        _profile.WasdRampSeconds = (float)RampSlider.Value;
        return _profile;
    }

    private void UpdateSliderLabels()
    {
        SensitivityLabel.Text = $"感度 ({SensitivitySlider.Value:0.000})";
        DeadzoneLabel.Text = $"アンチデッドゾーン ({DeadzoneSlider.Value:0.00})";
        AimAssistMinimumStickLabel.Text = $"AIM_MIN_STICK ({AimAssistMinimumStickSlider.Value:0.000})";
        SmoothLabel.Text = $"スムージング ({SmoothSlider.Value * 1000:0} ms)";
        RampLabel.Text = $"WASD ランプ ({RampSlider.Value * 1000:0} ms)";
        RightStickKeyStrengthLabel.Text = $"キー操作の傾き ({RightStickKeyStrengthSlider.Value:0}%)";
        SabLeftStickLabel.Text = $"左スティック方向キー出力率 ({SabLeftStickSlider.Value:0}%)";
        SabRightStickLabel.Text = $"マウス → 右スティック出力率 ({SabRightStickSlider.Value:0}%)";
        SabLeftTriggerLabel.Text = $"LT ({SabLeftTriggerSlider.Value:0}%)";
        SabRightTriggerLabel.Text = $"RT ({SabRightTriggerSlider.Value:0}%)";
        SabRampLabel.Text = $"押し込み／戻り時間 ({SabRampSlider.Value * 1000:0} ms)";
    }

    private void OnSabEnabledChanged(object sender, RoutedEventArgs e)
    {
        if (!IsLoaded || _updatingSliders)
        {
            return;
        }

        _profile.Sab ??= new();
        _profile.Sab.Enabled = SabEnabledCheck.IsChecked == true;
        SabSettingsPanel.IsEnabled = _profile.Sab.Enabled;
        if (_engine is not null)
        {
            _engine.Profile = _profile;
        }
    }

    private void OnSabSettingChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (!IsLoaded || _updatingSliders)
        {
            return;
        }

        _profile.Sab = new SabSettings
        {
            Enabled = SabEnabledCheck.IsChecked == true,
            LeftStickStrengthPercent = (float)SabLeftStickSlider.Value,
            RightStickStrengthPercent = (float)SabRightStickSlider.Value,
            LeftTriggerStrengthPercent = (float)SabLeftTriggerSlider.Value,
            RightTriggerStrengthPercent = (float)SabRightTriggerSlider.Value,
            RampSeconds = (float)SabRampSlider.Value
        };
        SabSettingsPanel.IsEnabled = _profile.Sab.Enabled;
        UpdateSabPresetSelection();
        UpdateSliderLabels();
        if (_engine is not null)
        {
            _engine.Profile = _profile;
        }
    }

    private void OnSabPresetSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (!IsLoaded || _updatingSliders || SabPresetCombo.SelectedItem is not ComboBoxItem item)
        {
            return;
        }

        var preset = item.Tag as string;
        var (left, right, leftTrigger, rightTrigger, ramp) = preset switch
        {
            "standard" => (100d, 100d, 100d, 100d, 0.035d),
            "precision" => (55d, 55d, 100d, 100d, 0.035d),
            "smooth" => (100d, 100d, 100d, 100d, 0.18d),
            "reduced" => (65d, 65d, 65d, 65d, 0.035d),
            _ => ((double)SabLeftStickSlider.Value, SabRightStickSlider.Value,
                SabLeftTriggerSlider.Value, SabRightTriggerSlider.Value, SabRampSlider.Value)
        };

        _updatingSliders = true;
        SabLeftStickSlider.Value = left;
        SabRightStickSlider.Value = right;
        SabLeftTriggerSlider.Value = leftTrigger;
        SabRightTriggerSlider.Value = rightTrigger;
        SabRampSlider.Value = ramp;
        if (preset is not "custom")
        {
            SabEnabledCheck.IsChecked = true;
        }
        _updatingSliders = false;

        _profile.Sab = new SabSettings
        {
            Enabled = SabEnabledCheck.IsChecked == true,
            LeftStickStrengthPercent = (float)left,
            RightStickStrengthPercent = (float)right,
            LeftTriggerStrengthPercent = (float)leftTrigger,
            RightTriggerStrengthPercent = (float)rightTrigger,
            RampSeconds = (float)ramp
        };
        SabSettingsPanel.IsEnabled = _profile.Sab.Enabled;
        UpdateSliderLabels();
        if (_engine is not null)
        {
            _engine.Profile = _profile;
        }
    }

    private void UpdateSabPresetSelection()
    {
        var sab = _profile.Sab;
        var selectedTag = sab is null ? "custom" :
            Math.Abs(sab.LeftStickStrengthPercent - 100f) < 0.01f &&
            Math.Abs(sab.RightStickStrengthPercent - 100f) < 0.01f &&
            Math.Abs(sab.LeftTriggerStrengthPercent - 100f) < 0.01f &&
            Math.Abs(sab.RightTriggerStrengthPercent - 100f) < 0.01f &&
            Math.Abs(sab.RampSeconds - 0.035f) < 0.001f ? "standard" :
            Math.Abs(sab.LeftStickStrengthPercent - 55f) < 0.01f &&
            Math.Abs(sab.RightStickStrengthPercent - 55f) < 0.01f &&
            Math.Abs(sab.LeftTriggerStrengthPercent - 100f) < 0.01f &&
            Math.Abs(sab.RightTriggerStrengthPercent - 100f) < 0.01f &&
            Math.Abs(sab.RampSeconds - 0.035f) < 0.001f ? "precision" :
            Math.Abs(sab.LeftStickStrengthPercent - 100f) < 0.01f &&
            Math.Abs(sab.RightStickStrengthPercent - 100f) < 0.01f &&
            Math.Abs(sab.LeftTriggerStrengthPercent - 100f) < 0.01f &&
            Math.Abs(sab.RightTriggerStrengthPercent - 100f) < 0.01f &&
            Math.Abs(sab.RampSeconds - 0.18f) < 0.001f ? "smooth" :
            Math.Abs(sab.LeftStickStrengthPercent - 65f) < 0.01f &&
            Math.Abs(sab.RightStickStrengthPercent - 65f) < 0.01f &&
            Math.Abs(sab.LeftTriggerStrengthPercent - 65f) < 0.01f &&
            Math.Abs(sab.RightTriggerStrengthPercent - 65f) < 0.01f &&
            Math.Abs(sab.RampSeconds - 0.035f) < 0.001f ? "reduced" : "custom";

        var previousState = _updatingSliders;
        _updatingSliders = true;
        SabPresetCombo.SelectedItem = SabPresetCombo.Items
            .OfType<ComboBoxItem>()
            .FirstOrDefault(item => Equals(item.Tag, selectedTag));
        _updatingSliders = previousState;
    }

    private void OnCurveChanged(object? sender, EventArgs e)
    {
        if (_updatingSliders) return;
        GetSelectedStickSettings().Curve = CurveEditorControl.GetCurve();
    }

    private static bool TryParseThemeColor(string? value, out Color color)
    {
        color = default;
        if (value is null || value.Length != 7 || value[0] != '#'
            || !byte.TryParse(value.AsSpan(1, 2), System.Globalization.NumberStyles.HexNumber, null, out var red)
            || !byte.TryParse(value.AsSpan(3, 2), System.Globalization.NumberStyles.HexNumber, null, out var green)
            || !byte.TryParse(value.AsSpan(5, 2), System.Globalization.NumberStyles.HexNumber, null, out var blue))
        {
            return false;
        }

        color = Color.FromRgb(red, green, blue);
        return true;
    }

    private void ApplyThemeColor(Color color)
    {
        Resources["AccentBrush"] = new SolidColorBrush(color);
        var luminance = (0.2126 * color.R + 0.7152 * color.G + 0.0722 * color.B) / 255;
        Resources["AccentForegroundBrush"] = new SolidColorBrush(luminance > 0.55
            ? Color.FromRgb(0x18, 0x1D, 0x27)
            : Color.FromRgb(0xED, 0xF2, 0xF7));
        Resources["PrimaryButtonBrush"] = new SolidColorBrush(Color.FromRgb(
            (byte)(color.R * 0.38),
            (byte)(color.G * 0.38),
            (byte)(color.B * 0.38)));
        ThemeColorPreview.Background = new SolidColorBrush(color);
    }

    private void PopulateBackgroundColorPalette()
    {
        BackgroundColorPalette.Children.Clear();
        foreach (var colorHex in BackgroundPaletteColors)
        {
            if (!TryParseThemeColor(colorHex, out var color))
            {
                continue;
            }

            var swatch = new Button
            {
                Width = 28,
                Height = 28,
                MinWidth = 28,
                Padding = new Thickness(0),
                Margin = new Thickness(2),
                Background = new SolidColorBrush(color),
                BorderBrush = new SolidColorBrush(Color.FromRgb(0x75, 0x82, 0x94)),
                BorderThickness = new Thickness(1),
                ToolTip = colorHex,
                Tag = colorHex
            };
            AutomationProperties.SetName(swatch, $"背景色 {colorHex}");
            swatch.Click += OnBackgroundColorSwatchClick;
            BackgroundColorPalette.Children.Add(swatch);
        }
    }

    private void ApplyBackgroundColor(Color color)
    {
        Resources["WindowBackgroundBrush"] = new SolidColorBrush(color);
        BackgroundColorPreview.Background = new SolidColorBrush(color);

        var luminance = (0.2126 * color.R + 0.7152 * color.G + 0.0722 * color.B) / 255;
        var foreground = luminance > 0.55
            ? Color.FromRgb(0x18, 0x1D, 0x27)
            : Color.FromRgb(0xED, 0xF2, 0xF7);
        Resources["ForegroundBrush"] = new SolidColorBrush(foreground);
        Resources["MutedBrush"] = new SolidColorBrush(luminance > 0.55
            ? Color.FromRgb(0x4B, 0x55, 0x65)
            : Color.FromRgb(0x9A, 0xA8, 0xBC));
    }

    private void LoadBackgroundImage()
    {
        var fileName = _appSettings.BackgroundImageFileName;
        if (string.IsNullOrWhiteSpace(fileName))
        {
            BackgroundImageNameText.Text = "画像未設定";
            BackgroundImageControl.Visibility = Visibility.Collapsed;
            ApplyBackgroundImagePanelOpacity();
            return;
        }

        if (!string.Equals(Path.GetFileName(fileName), fileName, StringComparison.Ordinal)
            || !IsSupportedBackgroundImage(fileName))
        {
            BackgroundImageStatusText.Text = "保存済みの背景画像設定が無効です。画像を選び直してください。";
            return;
        }

        var imagePath = Path.Combine(GetAppDataDirectory(), fileName);
        if (!File.Exists(imagePath))
        {
            BackgroundImageStatusText.Text = "保存済みの背景画像が見つかりません。画像を選び直してください。";
            BackgroundImageNameText.Text = "画像ファイルが見つかりません";
            return;
        }

        try
        {
            BackgroundImageControl.Source = LoadBackgroundBitmap(imagePath);
            BackgroundImageControl.Visibility = Visibility.Visible;
            BackgroundImageNameText.Text = fileName;
            UpdateBackgroundBlur();
            ApplyBackgroundImagePanelOpacity();
        }
        catch (Exception ex)
        {
            BackgroundImageStatusText.Text = $"背景画像を読み込めませんでした: {ex.Message}";
            AppLog.Error("背景画像の読み込みに失敗しました", ex);
        }
    }

    private static bool IsSupportedBackgroundImage(string fileName) =>
        Path.GetExtension(fileName).ToLowerInvariant() is ".png" or ".jpg" or ".jpeg" or ".bmp";

    private static BitmapImage LoadBackgroundBitmap(string imagePath)
    {
        using var stream = File.OpenRead(imagePath);
        var bitmap = new BitmapImage();
        bitmap.BeginInit();
        bitmap.CacheOption = BitmapCacheOption.OnLoad;
        bitmap.DecodePixelWidth = 2560;
        bitmap.StreamSource = stream;
        bitmap.EndInit();
        if ((long)bitmap.PixelWidth * bitmap.PixelHeight > 30_000_000)
        {
            throw new InvalidDataException("画像の解像度が大きすぎます。");
        }

        bitmap.Freeze();
        return bitmap;
    }

    private string GetAppDataDirectory() =>
        Path.GetDirectoryName(_appSettingsPath)
        ?? throw new InvalidOperationException("アプリ設定の保存先が無効です。");

    private void OnChooseBackgroundImageClick(object sender, RoutedEventArgs e)
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = "背景画像を選択",
            Filter = "画像ファイル (*.png;*.jpg;*.jpeg;*.bmp)|*.png;*.jpg;*.jpeg;*.bmp",
            CheckFileExists = true,
            Multiselect = false
        };
        if (dialog.ShowDialog(this) != true)
        {
            return;
        }

        string? copiedImagePath = null;
        var previousFileName = _appSettings.BackgroundImageFileName;
        try
        {
            var sourceInfo = new FileInfo(dialog.FileName);
            if (sourceInfo.Length > 25 * 1024 * 1024)
            {
                throw new InvalidDataException("画像ファイルは25 MB以下を選択してください。");
            }

            _ = LoadBackgroundBitmap(dialog.FileName);
            var extension = Path.GetExtension(dialog.FileName).ToLowerInvariant();
            var fileName = $"background-{Guid.NewGuid():N}{extension}";
            Directory.CreateDirectory(GetAppDataDirectory());
            copiedImagePath = Path.Combine(GetAppDataDirectory(), fileName);
            File.Copy(dialog.FileName, copiedImagePath);
            var loadedBitmap = LoadBackgroundBitmap(copiedImagePath);

            var updatedSettings = new PadBridgeAppSettings
            {
                ThemeColorHex = _appSettings.ThemeColorHex,
                BackgroundColorHex = _appSettings.BackgroundColorHex,
                BackgroundImageFileName = fileName,
                BackgroundBlurPercent = (int)Math.Round(BackgroundBlurSlider.Value),
                AimmyUsePadBridgeRightStick = _appSettings.AimmyUsePadBridgeRightStick,
                RtStatusOverlayEnabled = _appSettings.RtStatusOverlayEnabled
            };
            CopySequenceSettings(_appSettings, updatedSettings);
            PadBridgeAppSettingsStore.Save(_appSettingsPath, updatedSettings);
            _appSettings = updatedSettings;
            BackgroundImageControl.Source = loadedBitmap;
            BackgroundImageControl.Visibility = Visibility.Visible;
            BackgroundImageNameText.Text = fileName;
            UpdateBackgroundBlur();
            ApplyBackgroundImagePanelOpacity();
            BackgroundImageStatusText.Text = "背景画像を保存して適用しました。";
        }
        catch (Exception ex)
        {
            if (copiedImagePath is not null && File.Exists(copiedImagePath))
            {
                File.Delete(copiedImagePath);
            }

            _appSettings.BackgroundImageFileName = previousFileName;
            BackgroundImageStatusText.Text = $"背景画像を適用できませんでした: {ex.Message}";
            AppLog.Error("背景画像の設定に失敗しました", ex);
        }
    }

    private void OnClearBackgroundImageClick(object sender, RoutedEventArgs e)
    {
        var updatedSettings = new PadBridgeAppSettings
        {
            ThemeColorHex = _appSettings.ThemeColorHex,
            BackgroundColorHex = _appSettings.BackgroundColorHex,
            BackgroundImageFileName = string.Empty,
            BackgroundBlurPercent = (int)Math.Round(BackgroundBlurSlider.Value),
            AimmyUsePadBridgeRightStick = _appSettings.AimmyUsePadBridgeRightStick,
            RtStatusOverlayEnabled = _appSettings.RtStatusOverlayEnabled
        };
        CopySequenceSettings(_appSettings, updatedSettings);
        try
        {
            PadBridgeAppSettingsStore.Save(_appSettingsPath, updatedSettings);
            _appSettings = updatedSettings;
            BackgroundImageControl.Source = null;
            BackgroundImageControl.Visibility = Visibility.Collapsed;
            BackgroundImageNameText.Text = "画像未設定";
            ApplyBackgroundImagePanelOpacity();
            BackgroundImageStatusText.Text = "背景画像を解除しました。";
        }
        catch (Exception ex)
        {
            BackgroundImageStatusText.Text = $"背景画像を解除できませんでした: {ex.Message}";
            AppLog.Error("背景画像の解除に失敗しました", ex);
        }
    }

    private void OnBackgroundBlurChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (!IsLoaded)
        {
            return;
        }

        _appSettings.BackgroundBlurPercent = (int)Math.Round(BackgroundBlurSlider.Value);
        UpdateBackgroundBlur();
        _backgroundSettingsSaveTimer?.Stop();
        _backgroundSettingsSaveTimer?.Start();
    }

    private void UpdateBackgroundBlur()
    {
        var blurPercent = Math.Clamp((int)Math.Round(BackgroundBlurSlider.Value), 0, 100);
        BackgroundBlurLabel.Text = $"ぼかし: {blurPercent}%";
        BackgroundImageControl.Effect = new System.Windows.Media.Effects.BlurEffect
        {
            Radius = blurPercent * 0.3,
            RenderingBias = System.Windows.Media.Effects.RenderingBias.Performance
        };
    }

    private void ApplyBackgroundImagePanelOpacity()
    {
        var hasImage = BackgroundImageControl.Visibility == Visibility.Visible;
        var panelColor = Color.FromRgb(0x1B, 0x22, 0x30);
        var alternateColor = Color.FromRgb(0x20, 0x2A, 0x3A);
        Resources["PanelBrush"] = new SolidColorBrush(Color.FromArgb(
            hasImage ? (byte)0xD9 : (byte)0xFF, panelColor.R, panelColor.G, panelColor.B));
        Resources["PanelAltBrush"] = new SolidColorBrush(Color.FromArgb(
            hasImage ? (byte)0xD9 : (byte)0xFF, alternateColor.R, alternateColor.G, alternateColor.B));
    }

    private void OnBackgroundSettingsSaveTimerTick(object? sender, EventArgs e)
    {
        _backgroundSettingsSaveTimer?.Stop();
        try
        {
            PadBridgeAppSettingsStore.Save(_appSettingsPath, _appSettings);
            BackgroundImageStatusText.Text = "ぼかし量を保存しました。";
        }
        catch (Exception ex)
        {
            BackgroundImageStatusText.Text = $"ぼかし量を保存できませんでした: {ex.Message}";
            AppLog.Error("背景ぼかし設定の保存に失敗しました", ex);
        }
    }

    private void OnRightStickSequenceSettingsChanged(object? sender, EventArgs e)
    {
        RightStickSequence.SaveSettingsTo(_appSettings);
        _sequenceSettingsSaveTimer?.Stop();
        _sequenceSettingsSaveTimer?.Start();
    }

    private void OnRightStickJitterSettingsChanged(object? sender, EventArgs e)
    {
        RightStickJitter.SaveSettingsTo(_appSettings);
        _sequenceSettingsSaveTimer?.Stop();
        _sequenceSettingsSaveTimer?.Start();
    }

    private void OnRecoilAnalysisSettingsChanged(object? sender, EventArgs e)
    {
        RecoilAnalysis.SaveSettingsTo(_appSettings);
        _sequenceSettingsSaveTimer?.Stop();
        _sequenceSettingsSaveTimer?.Start();
    }

    private void OnSequenceSettingsSaveTimerTick(object? sender, EventArgs e)
    {
        _sequenceSettingsSaveTimer?.Stop();
        try
        {
            RightStickSequence.SaveSettingsTo(_appSettings);
            RightStickJitter.SaveSettingsTo(_appSettings);
            RecoilAnalysis.SaveSettingsTo(_appSettings);
            PadBridgeAppSettingsStore.Save(_appSettingsPath, _appSettings);
        }
        catch (Exception ex)
        {
            StatusText.Text = $"右スティック機能の設定を保存できませんでした: {ex.Message}";
            AppLog.Error("右スティック機能の設定保存に失敗しました", ex);
        }
    }

    private static void CopySequenceSettings(PadBridgeAppSettings source, PadBridgeAppSettings destination)
    {
        destination.RightStickSequenceEnabled = source.RightStickSequenceEnabled;
        destination.UnmatchedPresetRightStickEnabled = source.UnmatchedPresetRightStickEnabled;
        destination.UnmatchedPresetRightStickDownPercent = source.UnmatchedPresetRightStickDownPercent;
        destination.UnmatchedPresetRightStickVerticalDeadzonePercent = source.UnmatchedPresetRightStickVerticalDeadzonePercent;
        destination.UnmatchedPresetRightStickVerticalReductionPercent = source.UnmatchedPresetRightStickVerticalReductionPercent;
        destination.UnmatchedPresetRightStickRandomizeDownPercent = source.UnmatchedPresetRightStickRandomizeDownPercent;
        destination.UnmatchedPresetRightStickDecayDownPercent = source.UnmatchedPresetRightStickDecayDownPercent;
        destination.UnmatchedPresetRightStickDecayRatePercentPerSecond = source.UnmatchedPresetRightStickDecayRatePercentPerSecond;
        destination.UnmatchedPresetRightStickScopeOnly = source.UnmatchedPresetRightStickScopeOnly;
        destination.RightStickSequenceSteps = (source.RightStickSequenceSteps ?? new())
            .Select(step => new RightStickSequenceStepSettings
            {
                Direction = step.Direction,
                DurationSeconds = step.DurationSeconds,
                StrengthPercent = step.StrengthPercent,
                HorizontalStrengthPercent = step.HorizontalStrengthPercent,
                VerticalStrengthPercent = step.VerticalStrengthPercent
            })
            .ToList();
        destination.RightStickSequencePresets = (source.RightStickSequencePresets ?? new())
            .Select(preset => preset.Copy())
            .ToList();
        destination.RightStickSequenceActivePresetId = source.RightStickSequenceActivePresetId;
        destination.RightStickSequenceAutoSwitchEnabled = source.RightStickSequenceAutoSwitchEnabled;
        destination.WeaponOcrRegionXPercent = source.WeaponOcrRegionXPercent;
        destination.WeaponOcrRegionYPercent = source.WeaponOcrRegionYPercent;
        destination.WeaponOcrRegionWidthPercent = source.WeaponOcrRegionWidthPercent;
        destination.WeaponOcrRegionHeightPercent = source.WeaponOcrRegionHeightPercent;
        destination.RightStickColorSampleLocationSet = source.RightStickColorSampleLocationSet;
        destination.RightStickColorSampleXPercent = source.RightStickColorSampleXPercent;
        destination.RightStickColorSampleYPercent = source.RightStickColorSampleYPercent;
        destination.RightStickColorMonitorColors = source.RightStickColorMonitorColors?.ToList();
        destination.RightStickColorMonitoringMode = source.RightStickColorMonitoringMode;
        destination.RightStickColorReductionEnabled = source.RightStickColorReductionEnabled;
        destination.RightStickColorMatchStrictnessPercent = source.RightStickColorMatchStrictnessPercent;
        destination.RightStickColorReductionRules = (source.RightStickColorReductionRules ?? new())
            .Select(rule => new RightStickColorReductionRuleSettings
            {
                ColorHex = rule.ColorHex,
                VerticalReductionPercent = rule.VerticalReductionPercent,
                MonitorLocationSet = rule.MonitorLocationSet,
                MonitorXPercent = rule.MonitorXPercent,
                MonitorYPercent = rule.MonitorYPercent,
                StepReductions = (rule.StepReductions ?? new()).Select(step => new RightStickColorStepReductionSettings
                {
                    StepNumber = step.StepNumber,
                    HorizontalReductionPercent = step.HorizontalReductionPercent,
                    VerticalReductionPercent = step.VerticalReductionPercent
                }).ToList()
            })
            .ToList();
        destination.RightStickScopeReductionEnabled = source.RightStickScopeReductionEnabled;
        destination.RightStickSequenceRequiresScopeMatch = source.RightStickSequenceRequiresScopeMatch;
        destination.RightStickScopeMonitoringMode = source.RightStickScopeMonitoringMode;
        destination.RightStickScopeRecognitionIntervalSeconds = source.RightStickScopeRecognitionIntervalSeconds;
        destination.RightStickScopeRegionSet = source.RightStickScopeRegionSet;
        destination.RightStickScopeRegionXPercent = source.RightStickScopeRegionXPercent;
        destination.RightStickScopeRegionYPercent = source.RightStickScopeRegionYPercent;
        destination.RightStickScopeRegionWidthPercent = source.RightStickScopeRegionWidthPercent;
        destination.RightStickScopeRegionHeightPercent = source.RightStickScopeRegionHeightPercent;
        destination.RightStickScopeReductionProfiles = (source.RightStickScopeReductionProfiles ?? new())
            .Select(profile => new RightStickScopeReductionProfileSettings
            {
                Name = profile.Name,
                ShapeTemplateData = (profile.ShapeTemplateData ?? []).ToArray(),
                StepReductions = new ObservableCollection<RightStickScopeStepReductionSettings>(
                    (profile.StepReductions ?? new()).Select(step => new RightStickScopeStepReductionSettings
                    {
                        StepNumber = step.StepNumber,
                        HorizontalReductionPercent = step.HorizontalReductionPercent,
                        VerticalReductionPercent = step.VerticalReductionPercent
                    }))
            })
            .ToList();
        destination.RightStickSequenceStrengthPercent = source.RightStickSequenceStrengthPercent;
        destination.RightStickSequenceTriggerType = source.RightStickSequenceTriggerType;
        destination.RightStickSequenceTriggerVirtualKey = source.RightStickSequenceTriggerVirtualKey;
        destination.RightStickSequenceTriggerVirtualKeys = (source.RightStickSequenceTriggerVirtualKeys ?? new()).ToList();
        destination.RightStickSequenceTriggerButton = source.RightStickSequenceTriggerButton;
        destination.RightStickSequenceTriggerButtons = (source.RightStickSequenceTriggerButtons ?? new()).ToList();
        destination.RightStickSequencePlaybackMode = source.RightStickSequencePlaybackMode;
        destination.RightStickSequenceRandomizeSteps = source.RightStickSequenceRandomizeSteps;
        destination.RightStickJitterPattern = source.RightStickJitterPattern;
        destination.RightStickJitterStrengthPercent = source.RightStickJitterStrengthPercent;
        destination.RightStickJitterDirectionChangesPerSecond = source.RightStickJitterDirectionChangesPerSecond;
        destination.RightStickJitterTriggerButton = source.RightStickJitterTriggerButton;
        destination.RightStickJitterEnabled = source.RightStickJitterEnabled;
        destination.RightStickJitterMode = source.RightStickJitterMode;
        destination.RecoilAnalysisImagePath = source.RecoilAnalysisImagePath;
        destination.RecoilAnalysisVideoPath = source.RecoilAnalysisVideoPath;
        destination.RecoilAnalysisPoints = (source.RecoilAnalysisPoints ?? new())
            .Select(point => new RecoilAnalysisPointSettings
            {
                X = point.X,
                Y = point.Y,
                TimeMilliseconds = point.TimeMilliseconds,
                StrengthPercent = point.StrengthPercent
            })
            .ToList();
        destination.RecoilAnalysisTriggerButton = source.RecoilAnalysisTriggerButton;
        destination.RecoilAnalysisVideoSpeed = source.RecoilAnalysisVideoSpeed;
        destination.RecoilAnalysisVideoZoom = source.RecoilAnalysisVideoZoom;
    }

    private void OnBackgroundColorSwatchClick(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: string colorHex })
        {
            return;
        }

        BackgroundColorInput.Text = colorHex;
        OnApplyBackgroundColorClick(sender, e);
    }

    private void OnApplyBackgroundColorClick(object sender, RoutedEventArgs e)
    {
        if (!TryParseThemeColor(BackgroundColorInput.Text.Trim(), out var color))
        {
            BackgroundColorStatusText.Text = "カラーコードを #RRGGBB 形式で入力してください（例: #11151D）。";
            return;
        }

        var updatedSettings = new PadBridgeAppSettings
        {
            ThemeColorHex = _appSettings.ThemeColorHex,
            BackgroundColorHex = BackgroundColorInput.Text.Trim().ToUpperInvariant(),
            BackgroundImageFileName = _appSettings.BackgroundImageFileName,
            BackgroundBlurPercent = _appSettings.BackgroundBlurPercent,
            AimmyUsePadBridgeRightStick = _appSettings.AimmyUsePadBridgeRightStick,
            RtStatusOverlayEnabled = _appSettings.RtStatusOverlayEnabled
        };
        CopySequenceSettings(_appSettings, updatedSettings);
        try
        {
            PadBridgeAppSettingsStore.Save(_appSettingsPath, updatedSettings);
            _appSettings = updatedSettings;
            BackgroundColorInput.Text = _appSettings.BackgroundColorHex;
            ApplyBackgroundColor(color);
            BackgroundColorStatusText.Text = $"背景色を保存しました（{_appSettings.BackgroundColorHex}）。";
        }
        catch (Exception ex)
        {
            BackgroundColorStatusText.Text = $"背景色を保存できませんでした: {ex.Message}";
            AppLog.Error("背景色の保存に失敗しました", ex);
        }
    }

    private void PopulateThemeColorPalette()
    {
        ThemeColorPalette.Children.Clear();
        foreach (var colorHex in ThemePaletteColors)
        {
            if (!TryParseThemeColor(colorHex, out var color))
            {
                continue;
            }

            var swatch = new Button
            {
                Width = 28,
                Height = 28,
                MinWidth = 28,
                Padding = new Thickness(0),
                Margin = new Thickness(2),
                Background = new SolidColorBrush(color),
                BorderBrush = new SolidColorBrush(Color.FromRgb(0x75, 0x82, 0x94)),
                BorderThickness = new Thickness(1),
                ToolTip = colorHex,
                Tag = colorHex
            };
            AutomationProperties.SetName(swatch, $"テーマカラー {colorHex}");
            swatch.Click += OnThemeColorSwatchClick;
            ThemeColorPalette.Children.Add(swatch);
        }
    }

    private void OnThemeColorSwatchClick(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: string colorHex })
        {
            return;
        }

        ThemeColorInput.Text = colorHex;
        OnApplyThemeColorClick(sender, e);
    }

    private void OnApplyThemeColorClick(object sender, RoutedEventArgs e)
    {
        if (!TryParseThemeColor(ThemeColorInput.Text.Trim(), out var color))
        {
            ThemeColorStatusText.Text = "カラーコードを #RRGGBB 形式で入力してください（例: #62D7FF）。";
            return;
        }

        var updatedSettings = new PadBridgeAppSettings
        {
            ThemeColorHex = ThemeColorInput.Text.Trim().ToUpperInvariant(),
            BackgroundColorHex = _appSettings.BackgroundColorHex,
            BackgroundImageFileName = _appSettings.BackgroundImageFileName,
            BackgroundBlurPercent = _appSettings.BackgroundBlurPercent,
            AimmyUsePadBridgeRightStick = _appSettings.AimmyUsePadBridgeRightStick,
            RtStatusOverlayEnabled = _appSettings.RtStatusOverlayEnabled
        };
        CopySequenceSettings(_appSettings, updatedSettings);
        try
        {
            PadBridgeAppSettingsStore.Save(_appSettingsPath, updatedSettings);
            _appSettings = updatedSettings;
            ThemeColorInput.Text = _appSettings.ThemeColorHex;
            ApplyThemeColor(color);
            ThemeColorStatusText.Text = $"テーマカラーを保存しました（{_appSettings.ThemeColorHex}）。";
        }
        catch (Exception ex)
        {
            ThemeColorStatusText.Text = $"テーマカラーを保存できませんでした: {ex.Message}";
            AppLog.Error("テーマカラーの保存に失敗しました", ex);
        }
    }

    private void OnAddGeminiKeyClick(object sender, RoutedEventArgs e)
    {
        var apiKey = GeminiApiKeyInput.Password.Trim();
        if (apiKey.Length < 20)
        {
            GeminiApiKeyStatusText.Text = "有効なGemini APIキーを入力してください。";
            return;
        }

        if (_geminiApiKeys.Count >= 5)
        {
            GeminiApiKeyStatusText.Text = "APIキーは最大5個まで登録できます。";
            return;
        }

        if (_geminiApiKeys.Contains(apiKey, StringComparer.Ordinal))
        {
            GeminiApiKeyInput.Clear();
            GeminiApiKeyStatusText.Text = "このAPIキーはすでに登録されています。";
            return;
        }

        var updatedKeys = _geminiApiKeys.Append(apiKey).ToList();
        try
        {
            _geminiApiKeyStore.Save(updatedKeys);
            _geminiApiKeys = updatedKeys;
            GeminiApiKeyInput.Clear();
            RefreshGeminiApiKeyList();
            GeminiApiKeyStatusText.Text = $"APIキーを暗号化して保存しました（{_geminiApiKeys.Count}/5）。";
        }
        catch (Exception ex)
        {
            GeminiApiKeyStatusText.Text = $"APIキーを保存できませんでした: {ex.Message}";
            AppLog.Error("Gemini APIキー保存失敗", ex);
        }
    }

    private void RefreshGeminiApiKeyList()
    {
        GeminiApiKeyList.Children.Clear();
        for (var index = 0; index < _geminiApiKeys.Count; index++)
        {
            var capturedIndex = index;
            var key = _geminiApiKeys[index];
            var row = new DockPanel { Margin = new Thickness(0, 2, 0, 2) };
            var removeButton = new Button
            {
                Content = "削除",
                MinWidth = 56,
                Padding = new Thickness(8, 3, 8, 3),
                Tag = capturedIndex,
                HorizontalAlignment = HorizontalAlignment.Right
            };
            DockPanel.SetDock(removeButton, Dock.Right);
            removeButton.Click += OnRemoveGeminiKeyClick;
            var maskedKey = new TextBlock
            {
                Text = $"Gemini APIキー {index + 1}  ••••{key[^4..]}",
                VerticalAlignment = VerticalAlignment.Center,
                Foreground = new SolidColorBrush(Color.FromRgb(0xC4, 0xCF, 0xDD))
            };
            row.Children.Add(removeButton);
            row.Children.Add(maskedKey);
            GeminiApiKeyList.Children.Add(row);
        }
    }

    private void OnRemoveGeminiKeyClick(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: int index } || index < 0 || index >= _geminiApiKeys.Count)
        {
            return;
        }

        var updatedKeys = _geminiApiKeys.Where((_, keyIndex) => keyIndex != index).ToList();
        try
        {
            _geminiApiKeyStore.Save(updatedKeys);
            _geminiApiKeys = updatedKeys;
            RefreshGeminiApiKeyList();
            GeminiApiKeyStatusText.Text = $"APIキーを削除しました（{_geminiApiKeys.Count}/5）。";
        }
        catch (Exception ex)
        {
            GeminiApiKeyStatusText.Text = $"APIキーを削除できませんでした: {ex.Message}";
            AppLog.Error("Gemini APIキー削除失敗", ex);
        }
    }

    private async void OnGeneratePresetClick(object sender, RoutedEventArgs e)
    {
        if (_geminiApiKeys.Count == 0)
        {
            GeminiStatusText.Text = "先にGemini APIキーを登録してください。";
            return;
        }

        if (string.IsNullOrWhiteSpace(GeminiPromptInput.Text))
        {
            GeminiStatusText.Text = "作りたいコンフィグの要望を入力してください。";
            return;
        }

        GeneratePresetButton.IsEnabled = false;
        GeneratedPresetReview.Visibility = Visibility.Collapsed;
        _pendingGeneratedPreset = null;
        _pendingGeneratedPresetTargetId = null;
        _geminiGenerationCancellation?.Dispose();
        _geminiGenerationCancellation = new CancellationTokenSource();
        GeminiStatusText.Text = "Geminiがコンフィグを作成しています…";
        try
        {
            var editingExisting = EditSelectedPresetWithAiCheck.IsChecked == true;
            var targetPreset = editingExisting ? GetActivePreset() : null;
            var startingProfile = editingExisting
                ? CloneProfile(ReadProfileFromSliders())
                : null;
            _pendingGeneratedPresetTargetId = targetPreset?.Id;
            var generated = await _geminiConfigGenerator.GenerateAsync(
                GeminiPromptInput.Text,
                _geminiApiKeys,
                _geminiGenerationCancellation.Token,
                startingProfile,
                editingExisting);
            _pendingGeneratedPreset = generated;
            GeneratedPresetNameInput.Text = targetPreset?.Name ?? generated.Name;
            GeneratedPresetNameInput.IsReadOnly = editingExisting;
            GeneratedPresetNameLabel.Text = editingExisting
                ? "編集する既存プリセット（名前は維持されます）"
                : "プリセット名（AIが提案。保存前に編集できます）";
            GeneratedPresetDescription.Text = generated.Description;
            GeneratedPresetPreview.Text = generated.PreviewJson;
            AddGeneratedPresetButton.Visibility = editingExisting ? Visibility.Collapsed : Visibility.Visible;
            UpdateGeneratedPresetButton.Visibility = editingExisting ? Visibility.Visible : Visibility.Collapsed;
            GeneratedPresetReview.Visibility = Visibility.Visible;
            GeminiStatusText.Text = editingExisting
                ? $"「{targetPreset!.Name}」の変更案を確認し、更新ボタンで反映してください。"
                : "生成内容を確認し、必要なら名前を編集してプリセットに追加してください。";
        }
        catch (OperationCanceledException)
        {
            GeminiStatusText.Text = "コンフィグ生成をキャンセルしました。";
        }
        catch (Exception ex)
        {
            GeminiStatusText.Text = $"コンフィグ生成に失敗しました: {ex.Message}";
            AppLog.Error("Geminiコンフィグ生成失敗");
        }
        finally
        {
            GeneratePresetButton.IsEnabled = true;
        }
    }

    private void OnAddGeneratedPresetClick(object sender, RoutedEventArgs e)
    {
        if (_pendingGeneratedPreset is null)
        {
            GeminiStatusText.Text = "追加する生成結果がありません。";
            return;
        }

        var name = GeneratedPresetNameInput.Text.Trim();
        if (!IsValidPresetName(name))
        {
            GeminiStatusText.Text = "プリセット名は1～64文字で入力してください。";
            return;
        }

        if (_presetCatalog.Presets.Any(preset =>
                string.Equals(preset.Name, name, StringComparison.OrdinalIgnoreCase)))
        {
            GeminiStatusText.Text = "同じ名前のプリセットがすでにあります。名前を変更してください。";
            return;
        }

        try
        {
            _pendingGeneratedPreset.Profile.Name = name;
            var previousActiveId = _presetCatalog.ActivePresetId;
            AddPreset(name, _pendingGeneratedPreset.Profile, select: false, description: _pendingGeneratedPreset.Description);
            var generatedPreset = _presetCatalog.Presets[^1];
            _presetCatalog.ActivePresetId = generatedPreset.Id;
            try
            {
                ProfilePresetCatalogStore.Save(_presetCatalogPath, _presetCatalog);
            }
            catch
            {
                _presetCatalog.Presets.Remove(generatedPreset);
                _presetCatalog.ActivePresetId = previousActiveId;
                throw;
            }

            _profile = generatedPreset.Profile;
            RefreshPresetSelector();
            RefreshSelectedPresetDescription();
            ApplyProfileToSliders();
            _selectedLayer = 0;
            RefreshLayerControls();
            if (_engine is not null)
            {
                _engine.Profile = _profile;
            }

            GeneratedPresetReview.Visibility = Visibility.Collapsed;
            GeminiStatusText.Text = $"AI生成コンフィグ「{name}」をプリセットに追加しました。";
            StatusText.Text = $"プリセット「{name}」に切り替えました。";
            _pendingGeneratedPreset = null;
        }
        catch (Exception ex)
        {
            GeminiStatusText.Text = $"プリセットに追加できませんでした: {ex.Message}";
            AppLog.Error("AI生成プリセットの追加失敗", ex);
        }
    }

    private void OnUpdateGeneratedPresetClick(object sender, RoutedEventArgs e)
    {
        if (_pendingGeneratedPreset is null || _pendingGeneratedPresetTargetId is null)
        {
            GeminiStatusText.Text = "更新する生成結果または対象プリセットがありません。";
            return;
        }

        var targetPreset = _presetCatalog.Presets.FirstOrDefault(
            preset => preset.Id == _pendingGeneratedPresetTargetId);
        if (targetPreset is null)
        {
            GeminiStatusText.Text = "編集対象のプリセットが見つかりません。もう一度選択して生成してください。";
            return;
        }

        var previousProfile = CloneProfile(targetPreset.Profile);
        var previousDescription = targetPreset.Description;
        var previousActivePresetId = _presetCatalog.ActivePresetId;
        try
        {
            _pendingGeneratedPreset.Profile.Name = targetPreset.Name;
            targetPreset.Profile = _pendingGeneratedPreset.Profile;
            targetPreset.Description = _pendingGeneratedPreset.Description;
            _presetCatalog.ActivePresetId = targetPreset.Id;
            try
            {
                ProfilePresetCatalogStore.Save(_presetCatalogPath, _presetCatalog);
            }
            catch
            {
                targetPreset.Profile = previousProfile;
                targetPreset.Description = previousDescription;
                _presetCatalog.ActivePresetId = previousActivePresetId;
                throw;
            }

            _profile = targetPreset.Profile;
            RefreshPresetSelector();
            ApplyProfileToSliders();
            _selectedLayer = 0;
            RefreshLayerControls();
            if (_engine is not null)
            {
                _engine.Profile = _profile;
            }

            GeneratedPresetReview.Visibility = Visibility.Collapsed;
            GeminiStatusText.Text = $"AIの変更を「{targetPreset.Name}」に反映しました。";
            StatusText.Text = $"プリセット「{targetPreset.Name}」をAIの変更内容で更新しました。";
            _pendingGeneratedPreset = null;
            _pendingGeneratedPresetTargetId = null;
        }
        catch (Exception ex)
        {
            GeminiStatusText.Text = $"プリセットを更新できませんでした: {ex.Message}";
            AppLog.Error("AIによる既存プリセット更新失敗", ex);
        }
    }

    private static MappingProfile CloneProfile(MappingProfile profile)
    {
        return JsonSerializer.Deserialize(
                JsonSerializer.Serialize(profile, MappingJsonContext.Default.MappingProfile),
                MappingJsonContext.Default.MappingProfile)
            ?? throw new InvalidOperationException("プロファイルを複製できませんでした。");
    }

    // ════════════════════════════════════════════════════════════════
    //  Profile Save / Load
    // ════════════════════════════════════════════════════════════════

    private ProfilePreset GetActivePreset()
    {
        return _presetCatalog.Presets.FirstOrDefault(preset => preset.Id == _presetCatalog.ActivePresetId)
            ?? _presetCatalog.Presets.FirstOrDefault()
            ?? throw new InvalidOperationException("プリセット一覧が空です。");
    }

    private void AddPreset(string name, MappingProfile profile, bool select, string description = "")
    {
        var preset = new ProfilePreset
        {
            Name = name,
            Description = description,
            Profile = profile
        };
        profile.Name = name;
        _presetCatalog.Presets.Add(preset);
        if (select)
        {
            _presetCatalog.ActivePresetId = preset.Id;
            _profile = profile;
        }
    }

    private string GetUniquePresetName(string baseName)
    {
        var trimmedName = baseName.Trim();
        var candidate = trimmedName;
        var suffix = 2;
        while (_presetCatalog.Presets.Any(preset =>
                   string.Equals(preset.Name, candidate, StringComparison.OrdinalIgnoreCase)))
        {
            candidate = $"{trimmedName} ({suffix++})";
        }

        return candidate;
    }

    private void SaveActivePreset(bool saveLegacyProfile = false)
    {
        _profile = ReadProfileFromSliders();
        var activePreset = GetActivePreset();
        activePreset.Profile = _profile;
        activePreset.Profile.Name = activePreset.Name;
        _presetCatalog.ActivePresetId = activePreset.Id;
        ProfilePresetCatalogStore.Save(_presetCatalogPath, _presetCatalog);
        if (saveLegacyProfile)
        {
            _profile.Save(_profilePath);
        }
    }

    private void RefreshPresetSelector()
    {
        _updatingPresetSelector = true;
        PresetSelector.Items.Clear();
        foreach (var preset in _presetCatalog.Presets)
        {
            PresetSelector.Items.Add(new ComboBoxItem { Content = preset.Name, Tag = preset.Id });
        }

        PresetSelector.SelectedItem = PresetSelector.Items
            .OfType<ComboBoxItem>()
            .FirstOrDefault(item => string.Equals(item.Tag?.ToString(), _presetCatalog.ActivePresetId, StringComparison.Ordinal));
        ActivePresetNameText.Text = _presetCatalog.Presets
            .FirstOrDefault(preset => preset.Id == _presetCatalog.ActivePresetId)?.Name
            ?? "プリセット未選択";
        _updatingPresetSelector = false;
        RefreshSelectedPresetDescription();
    }

    private void RefreshSelectedPresetDescription()
    {
        var description = _presetCatalog.Presets
            .FirstOrDefault(preset => preset.Id == _presetCatalog.ActivePresetId)?.Description;
        SelectedPresetDescriptionText.Text = string.IsNullOrWhiteSpace(description)
            ? "このプリセットにはAIによる説明がありません。"
            : description;
    }

    private void OnPresetSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_updatingPresetSelector || PresetSelector.SelectedItem is not ComboBoxItem { Tag: string presetId } ||
            presetId == _presetCatalog.ActivePresetId)
        {
            return;
        }

        try
        {
            SaveActivePreset();
            var previousActivePresetId = _presetCatalog.ActivePresetId;
            var previousProfile = _profile;
            var selectedPreset = _presetCatalog.Presets.FirstOrDefault(preset => preset.Id == presetId)
                ?? throw new InvalidOperationException("選択したプリセットが見つかりません。");
            _presetCatalog.ActivePresetId = selectedPreset.Id;
            _profile = selectedPreset.Profile;
            _profile.Name = selectedPreset.Name;
            RefreshSelectedPresetDescription();
            try
            {
                ProfilePresetCatalogStore.Save(_presetCatalogPath, _presetCatalog);
            }
            catch
            {
                _presetCatalog.ActivePresetId = previousActivePresetId;
                _profile = previousProfile;
                throw;
            }

            ApplyProfileToSliders();
            _selectedLayer = 0;
            RefreshLayerControls();
            if (_engine is not null) _engine.Profile = _profile;
            StatusText.Text = $"プリセット「{selectedPreset.Name}」に切り替えました。";
        }
        catch (Exception ex)
        {
            RefreshPresetSelector();
            ApplyProfileToSliders();
            _selectedLayer = 0;
            RefreshLayerControls();
            if (_engine is not null) _engine.Profile = _profile;
            StatusText.Text = $"プリセット切替に失敗しました: {ex.Message}";
            AppLog.Error("プリセット切替失敗", ex);
        }
    }

    private void OnSaveClick(object sender, RoutedEventArgs e)
    {
        try
        {
            SaveActivePreset(saveLegacyProfile: true);
            StatusText.Text = $"プリセット「{GetActivePreset().Name}」を保存しました。";
            AppLog.Info("アクティブプリセットを保存した");
        }
        catch (Exception ex)
        {
            StatusText.Text = $"保存に失敗しました: {ex.Message}";
            AppLog.Error("プロファイル保存失敗", ex);
        }
    }

    private void OnPresetActionsClick(object sender, RoutedEventArgs e)
    {
        PresetActionsButton.ContextMenu.IsOpen = true;
    }

    private void OnSaveAsClick(object sender, RoutedEventArgs e)
    {
        var name = PromptForText("別名でプリセットを保存", _profile.Name);
        if (name is null)
        {
            return;
        }

        var normalizedName = name.Trim();
        if (!IsValidPresetName(normalizedName))
        {
            StatusText.Text = "プリセット名は1～64文字で入力してください。";
            return;
        }

        if (_presetCatalog.Presets.Any(preset =>
                string.Equals(preset.Name, normalizedName, StringComparison.OrdinalIgnoreCase)))
        {
            StatusText.Text = "同じ名前のプリセットがすでにあります。";
            return;
        }

        try
        {
            var profile = ReadProfileFromSliders();
            var clone = JsonSerializer.Deserialize(
                JsonSerializer.Serialize(profile, MappingJsonContext.Default.MappingProfile),
                MappingJsonContext.Default.MappingProfile)
                ?? throw new InvalidOperationException("現在の設定を複製できませんでした。");
            var previousActiveId = _presetCatalog.ActivePresetId;
            AddPreset(normalizedName, clone, select: false);
            var newPreset = _presetCatalog.Presets[^1];
            _presetCatalog.ActivePresetId = newPreset.Id;
            try
            {
                ProfilePresetCatalogStore.Save(_presetCatalogPath, _presetCatalog);
            }
            catch
            {
                _presetCatalog.Presets.Remove(newPreset);
                _presetCatalog.ActivePresetId = previousActiveId;
                throw;
            }

            _profile = clone;
            if (_engine is not null) _engine.Profile = _profile;
            RefreshPresetSelector();
            StatusText.Text = $"新しいプリセット「{normalizedName}」を保存しました。";
        }
        catch (Exception ex)
        {
            StatusText.Text = $"プリセット保存に失敗しました: {ex.Message}";
            AppLog.Error("別名プリセット保存失敗", ex);
        }
    }

    private void OnRenamePresetClick(object sender, RoutedEventArgs e)
    {
        var activePreset = GetActivePreset();
        var name = PromptForText("プリセット名を変更", activePreset.Name);
        if (name is null)
        {
            return;
        }

        var normalizedName = name.Trim();
        if (!IsValidPresetName(normalizedName))
        {
            StatusText.Text = "プリセット名は1～64文字で入力してください。";
            return;
        }

        if (_presetCatalog.Presets.Any(preset => preset.Id != activePreset.Id &&
                string.Equals(preset.Name, normalizedName, StringComparison.OrdinalIgnoreCase)))
        {
            StatusText.Text = "同じ名前のプリセットがすでにあります。";
            return;
        }

        var previousName = activePreset.Name;
        activePreset.Name = normalizedName;
        activePreset.Profile.Name = normalizedName;
        try
        {
            ProfilePresetCatalogStore.Save(_presetCatalogPath, _presetCatalog);
            RefreshPresetSelector();
            StatusText.Text = $"プリセット名を「{normalizedName}」に変更しました。";
        }
        catch (Exception ex)
        {
            activePreset.Name = previousName;
            activePreset.Profile.Name = previousName;
            StatusText.Text = $"プリセット名の保存に失敗しました: {ex.Message}";
            AppLog.Error("プリセット名変更失敗", ex);
        }
    }

    private void OnDeletePresetClick(object sender, RoutedEventArgs e)
    {
        if (_presetCatalog.Presets.Count <= 1)
        {
            StatusText.Text = "最後のプリセットは削除できません。";
            return;
        }

        var activePreset = GetActivePreset();
        if (MessageBox.Show(
                $"プリセット「{activePreset.Name}」を削除しますか？",
                "プリセット削除",
                MessageBoxButton.YesNo,
                MessageBoxImage.Warning) != MessageBoxResult.Yes)
        {
            return;
        }

        var removedIndex = _presetCatalog.Presets.IndexOf(activePreset);
        var previousActiveId = _presetCatalog.ActivePresetId;
        _presetCatalog.Presets.Remove(activePreset);
        var nextPreset = _presetCatalog.Presets[0];
        _presetCatalog.ActivePresetId = nextPreset.Id;
        try
        {
            ProfilePresetCatalogStore.Save(_presetCatalogPath, _presetCatalog);
            _profile = nextPreset.Profile;
            _profile.Name = nextPreset.Name;
            ApplyProfileToSliders();
            _selectedLayer = 0;
            RefreshLayerControls();
            if (_engine is not null) _engine.Profile = _profile;
            RefreshPresetSelector();
            StatusText.Text = $"プリセット「{activePreset.Name}」を削除しました。";
        }
        catch (Exception ex)
        {
            _presetCatalog.Presets.Insert(removedIndex, activePreset);
            _presetCatalog.ActivePresetId = previousActiveId;
            RefreshPresetSelector();
            StatusText.Text = $"プリセット削除の保存に失敗しました: {ex.Message}";
            AppLog.Error("プリセット削除失敗", ex);
        }
    }

    private static bool IsValidPresetName(string name) =>
        name.Length is > 0 and <= 64 && !name.Any(char.IsControl);

    private string? PromptForText(string title, string initialValue)
    {
        var textBox = new TextBox
        {
            Text = initialValue,
            MinWidth = 320,
            Margin = new Thickness(0, 0, 0, 12),
            Padding = new Thickness(8, 6, 8, 6)
        };
        var acceptButton = new Button
        {
            Content = "決定",
            IsDefault = true,
            MinWidth = 80,
            HorizontalAlignment = HorizontalAlignment.Right
        };
        var cancelButton = new Button
        {
            Content = "キャンセル",
            IsCancel = true,
            MinWidth = 80,
            HorizontalAlignment = HorizontalAlignment.Right
        };
        var buttonPanel = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right
        };
        buttonPanel.Children.Add(cancelButton);
        buttonPanel.Children.Add(acceptButton);
        var content = new StackPanel { Margin = new Thickness(16) };
        content.Children.Add(new TextBlock { Text = "名前", Margin = new Thickness(0, 0, 0, 6) });
        content.Children.Add(textBox);
        content.Children.Add(buttonPanel);
        var dialog = new Window
        {
            Title = title,
            Owner = this,
            Content = content,
            SizeToContent = SizeToContent.WidthAndHeight,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            ResizeMode = ResizeMode.NoResize,
            Background = new SolidColorBrush(Color.FromRgb(0x1B, 0x22, 0x30)),
            Foreground = new SolidColorBrush(Color.FromRgb(0xED, 0xF2, 0xF7))
        };
        acceptButton.Click += (_, _) => dialog.DialogResult = true;
        return dialog.ShowDialog() == true ? textBox.Text : null;
    }

    private void OnLoadClick(object sender, RoutedEventArgs e)
    {
        try
        {
            var dlg = new Microsoft.Win32.OpenFileDialog
            {
                Title = "プロファイルを読み込み",
                Filter = "JSON ファイル|*.json",
                InitialDirectory = Path.GetDirectoryName(_profilePath) ?? ""
            };
            if (dlg.ShowDialog() != true)
            {
                return;
            }

            var json = File.ReadAllText(dlg.FileName);
            var loaded = JsonSerializer.Deserialize(json, MappingJsonContext.Default.MappingProfile);
            if (loaded is null)
            {
                StatusText.Text = "プロファイルの解析に失敗しました。";
                return;
            }

            loaded.Normalize();
            var importName = GetUniquePresetName(Path.GetFileNameWithoutExtension(dlg.FileName));
            AddPreset(importName, loaded, select: true);
            ProfilePresetCatalogStore.Save(_presetCatalogPath, _presetCatalog);
            RefreshPresetSelector();
            ApplyProfileToSliders();
            _selectedLayer = 0;
            RefreshLayerControls();
            if (_engine is not null) _engine.Profile = _profile;
            StatusText.Text = $"プリセット「{importName}」として読み込みました。";
            AppLog.Info($"プロファイルを読み込んだ: {dlg.FileName}");
        }
        catch (Exception ex)
        {
            StatusText.Text = $"読み込みに失敗しました: {ex.Message}";
            AppLog.Error("プロファイル読み込み失敗", ex);
        }
    }

    // ════════════════════════════════════════════════════════════════
    //  Binding editor — panel population
    // ════════════════════════════════════════════════════════════════

    private void PopulateAllBindingPanels()
    {
        _bindingLabels.Clear();
        PopulatePanel(FacePanel, FaceTargets);
        PopulatePanel(ShoulderPanel, ShoulderTargets);
        PopulatePanel(ThumbMenuPanel, ThumbMenuTargets);
        PopulatePanel(DpadPanel, DpadTargets);
        PopulatePanel(LStickPanel, LStickTargets);
        PopulatePanel(RStickPanel, RStickTargets);
        RefreshMacroPanel();
    }

    private void OnAddMacroClick(object sender, RoutedEventArgs e)
    {
        var macros = GetSelectedMacroBindings();
        macros.Add(new MacroBinding { Name = $"Macro {macros.Count + 1}" });
        RefreshMacroPanel();
        UpdateMacroProfile();
    }

    private void OnAddKeyboardOutputBindingClick(object sender, RoutedEventArgs e) =>
        StartKeyboardOutputBindingCapture();

    private void RefreshKeyboardOutputBindings()
    {
        KeyboardOutputBindingPanel.Children.Clear();
        foreach (var (sourceKey, outputKey) in GetSelectedKeyboardOutputBindings().OrderBy(pair => pair.Key))
        {
            var row = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                Margin = new Thickness(0, 0, 0, 6),
                VerticalAlignment = VerticalAlignment.Center
            };
            row.Children.Add(new TextBlock
            {
                Text = $"{KeyNameHelper.VirtualKeyToName(sourceKey)}  →  {KeyNameHelper.VirtualKeyToName(outputKey)}",
                MinWidth = 190,
                VerticalAlignment = VerticalAlignment.Center
            });
            var changeButton = new Button { Content = "変更", MinWidth = 58 };
            changeButton.Click += (_, _) => StartKeyboardOutputBindingCapture(sourceKey);
            row.Children.Add(changeButton);
            var removeButton = new Button { Content = "×", MinWidth = 34 };
            removeButton.Click += (_, _) =>
            {
                GetSelectedKeyboardOutputBindings().Remove(sourceKey);
                RefreshKeyboardOutputBindings();
                UpdateMacroProfile();
            };
            row.Children.Add(removeButton);
            KeyboardOutputBindingPanel.Children.Add(row);
        }
    }

    private void StartKeyboardOutputBindingCapture(int? editingSourceKey = null)
    {
        if (_recordingMacro is not null)
        {
            StopMacroRecording();
        }

        StopCapture();
        _capturingKeyboardOutputBinding = true;
        _capturingKeyboardOutputSource = true;
        _pendingKeyboardOutputSource = null;
        _editingKeyboardOutputSource = editingSourceKey;
        StatusText.Text = "変換元キーを入力してください。Escでキャンセル。";
    }

    private void RefreshMacroPanel()
    {
        MacroBindingPanel.Children.Clear();
        foreach (var macro in GetSelectedMacroBindings())
        {
            MacroBindingPanel.Children.Add(CreateMacroEditor(macro));
        }
    }

    private UIElement CreateMacroEditor(MacroBinding macro)
    {
        var editor = new Border
        {
            Background = (Brush)FindResource("PanelBrush"),
            BorderBrush = new SolidColorBrush(Color.FromRgb(0x35, 0x42, 0x55)),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(6),
            Padding = new Thickness(10),
            Margin = new Thickness(0, 0, 0, 8)
        };
        var content = new StackPanel();
        editor.Child = content;

        var heading = new WrapPanel { VerticalAlignment = VerticalAlignment.Center };
        var name = new TextBox
        {
            Text = macro.Name,
            Width = 150,
            Margin = new Thickness(0, 0, 6, 4),
            ToolTip = "マクロ名"
        };
        name.TextChanged += (_, _) =>
        {
            macro.Name = name.Text;
            UpdateMacroProfile();
        };
        heading.Children.Add(name);

        var modePicker = new ComboBox
        {
            Width = 90,
            Margin = new Thickness(0, 0, 6, 4),
            ItemsSource = new[]
            {
                new ComboBoxItem { Content = "ホールド", Tag = ShiftMode.Hold },
                new ComboBoxItem { Content = "トグル", Tag = ShiftMode.Toggle }
            }
        };
        modePicker.SelectedItem = modePicker.Items
            .Cast<ComboBoxItem>()
            .First(item => Equals(item.Tag, macro.Mode));
        modePicker.SelectionChanged += (_, _) =>
        {
            if (modePicker.SelectedItem is ComboBoxItem { Tag: ShiftMode mode })
            {
                macro.Mode = mode;
                UpdateMacroProfile();
            }
        };
        heading.Children.Add(modePicker);

        var trigger = new Button
        {
            Content = macro.InputAssigned ? GetMacroTriggerName(macro) : "入力を設定",
            Margin = new Thickness(0, 0, 6, 4),
            ToolTip = "このマクロを起動するキーまたはマウスボタン"
        };
        trigger.Click += (_, _) => StartMacroTriggerCapture(macro, trigger);
        heading.Children.Add(trigger);

        var remove = new Button
        {
            Content = "削除",
            Margin = new Thickness(0, 0, 0, 4)
        };
        remove.Click += (_, _) =>
        {
            if (ReferenceEquals(_recordingMacro, macro))
            {
                StopMacroRecording();
            }

            GetSelectedMacroBindings().Remove(macro);
            RefreshMacroPanel();
            UpdateMacroProfile();
        };
        heading.Children.Add(remove);
        content.Children.Add(heading);

        var sequenceCheck = new CheckBox
        {
            Content = "手順マクロ（連打ではなく、ボタン／遅延を順番に実行）",
            IsChecked = macro.IsSequence,
            Margin = new Thickness(0, 2, 0, 6)
        };
        sequenceCheck.Checked += (_, _) => SetMacroSequence(macro, true);
        sequenceCheck.Unchecked += (_, _) => SetMacroSequence(macro, false);
        content.Children.Add(sequenceCheck);

        var randomRow = new WrapPanel { VerticalAlignment = VerticalAlignment.Center };
        var randomCheck = new CheckBox
        {
            Content = "ランダム遅延（各待ち時間に0〜",
            IsChecked = macro.RandomDelayEnabled,
            VerticalAlignment = VerticalAlignment.Center
        };
        randomCheck.Checked += (_, _) =>
        {
            macro.RandomDelayEnabled = true;
            UpdateMacroProfile();
        };
        randomCheck.Unchecked += (_, _) =>
        {
            macro.RandomDelayEnabled = false;
            UpdateMacroProfile();
        };
        randomRow.Children.Add(randomCheck);
        var jitter = new TextBox
        {
            Text = macro.RandomDelayMaxMs.ToString(),
            Width = 48,
            Margin = new Thickness(2, 0, 2, 0),
            VerticalContentAlignment = VerticalAlignment.Center
        };
        jitter.TextChanged += (_, _) =>
        {
            if (int.TryParse(jitter.Text, out var milliseconds))
            {
                macro.RandomDelayMaxMs = Math.Clamp(milliseconds, 0, 1000);
                UpdateMacroProfile();
            }
        };
        randomRow.Children.Add(jitter);
        randomRow.Children.Add(new TextBlock
        {
            Text = "msの範囲）",
            VerticalAlignment = VerticalAlignment.Center
        });
        content.Children.Add(randomRow);

        if (!macro.IsSequence)
        {
            var repeatRow = new WrapPanel { Margin = new Thickness(0, 6, 0, 0) };
            var targetPicker = CreateMacroTargetPicker(macro.RepeatTarget, target =>
            {
                macro.RepeatTarget = target;
                UpdateMacroProfile();
            });
            repeatRow.Children.Add(new TextBlock
            {
                Text = "連打するボタン",
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, 0, 6, 0)
            });
            repeatRow.Children.Add(targetPicker);
            var interval = CreateMacroNumberBox(macro.RepeatIntervalMs, 10, 60000, value =>
            {
                macro.RepeatIntervalMs = value;
                macro.PressDurationMs = Math.Min(macro.PressDurationMs, value);
                UpdateMacroProfile();
            });
            repeatRow.Children.Add(new TextBlock
            {
                Text = "間隔(ms)",
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(8, 0, 4, 0)
            });
            repeatRow.Children.Add(interval);
            var pressDuration = CreateMacroNumberBox(macro.PressDurationMs, 1, 60000, value =>
            {
                macro.PressDurationMs = Math.Clamp(value, 1, macro.RepeatIntervalMs);
                UpdateMacroProfile();
            });
            repeatRow.Children.Add(new TextBlock
            {
                Text = "押す長さ(ms)",
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(8, 0, 4, 0)
            });
            repeatRow.Children.Add(pressDuration);
            content.Children.Add(repeatRow);
        }
        else
        {
            var stepTools = new WrapPanel { Margin = new Thickness(0, 6, 0, 0) };
            var stepTarget = CreateMacroTargetPicker(GamepadTarget.ButtonA, _ => { });
            stepTools.Children.Add(stepTarget);
            var pressButton = new Button
            {
                Content = "ボタン追加",
                Margin = new Thickness(4, 0, 0, 0)
            };
            pressButton.Click += (_, _) =>
            {
                if (stepTarget.SelectedItem is ComboBoxItem { Tag: GamepadTarget target })
                {
                    macro.Steps.Add(new MacroStep { Kind = MacroStepKind.Press, Target = target });
                    macro.Steps.Add(new MacroStep { Kind = MacroStepKind.Delay, DurationMs = 100 });
                    macro.Steps.Add(new MacroStep { Kind = MacroStepKind.Release, Target = target });
                    RefreshMacroPanel();
                    UpdateMacroProfile();
                }
            };
            stepTools.Children.Add(pressButton);
            var delayMs = new TextBox
            {
                Text = "100",
                Width = 55,
                Margin = new Thickness(8, 0, 2, 0),
                VerticalContentAlignment = VerticalAlignment.Center
            };
            stepTools.Children.Add(delayMs);
            var delayButton = new Button { Content = "遅延追加", Margin = new Thickness(2, 0, 0, 0) };
            delayButton.Click += (_, _) =>
            {
                if (int.TryParse(delayMs.Text, out var value))
                {
                    macro.Steps.Add(new MacroStep { Kind = MacroStepKind.Delay, DurationMs = Math.Clamp(value, 1, 60000) });
                    RefreshMacroPanel();
                    UpdateMacroProfile();
                }
            };
            stepTools.Children.Add(delayButton);

            var record = new Button
            {
                Content = ReferenceEquals(_recordingMacro, macro) ? "記録停止" : "キー入力を記録",
                Margin = new Thickness(8, 0, 0, 0)
            };
            record.Click += (_, _) =>
            {
                if (ReferenceEquals(_recordingMacro, macro))
                {
                    StopMacroRecording();
                }
                else
                {
                    StartMacroRecording(macro);
                }

                RefreshMacroPanel();
            };
            stepTools.Children.Add(record);
            var clearSteps = new Button
            {
                Content = "手順クリア",
                Margin = new Thickness(4, 0, 0, 0),
                IsEnabled = macro.Steps.Count > 0
            };
            clearSteps.Click += (_, _) =>
            {
                macro.Steps.Clear();
                RefreshMacroPanel();
                UpdateMacroProfile();
            };
            stepTools.Children.Add(clearSteps);
            content.Children.Add(stepTools);

            foreach (var (step, index) in macro.Steps.Select((step, index) => (step, index)).ToArray())
            {
                var stepRow = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 3, 0, 0) };
                var description = step.Kind switch
                {
                    MacroStepKind.Press => $"押す: {KeyNameHelper.TargetToName(step.Target)}",
                    MacroStepKind.Release => $"離す: {KeyNameHelper.TargetToName(step.Target)}",
                    _ => $"遅延: {step.DurationMs}ms"
                };
                stepRow.Children.Add(new TextBlock
                {
                    Text = $"{index + 1}. {description}",
                    VerticalAlignment = VerticalAlignment.Center,
                    MinWidth = 180
                });
                var deleteStep = new Button { Content = "×", MinWidth = 30 };
                deleteStep.Click += (_, _) =>
                {
                    macro.Steps.Remove(step);
                    RefreshMacroPanel();
                    UpdateMacroProfile();
                };
                stepRow.Children.Add(deleteStep);
                content.Children.Add(stepRow);
            }
        }

        return editor;
    }

    private static ComboBox CreateMacroTargetPicker(GamepadTarget selected, Action<GamepadTarget> changed)
    {
        var picker = new ComboBox
        {
            Width = 130,
            ItemsSource = MacroTargets.Select(target => new ComboBoxItem
            {
                Content = KeyNameHelper.TargetToName(target),
                Tag = target
            }).ToArray()
        };
        picker.SelectedItem = picker.Items
            .Cast<ComboBoxItem>()
            .First(item => Equals(item.Tag, selected));
        picker.SelectionChanged += (_, _) =>
        {
            if (picker.SelectedItem is ComboBoxItem { Tag: GamepadTarget target })
            {
                changed(target);
            }
        };
        return picker;
    }

    private static TextBox CreateMacroNumberBox(int value, int minimum, int maximum, Action<int> changed)
    {
        var box = new TextBox
        {
            Text = value.ToString(),
            Width = 65,
            VerticalContentAlignment = VerticalAlignment.Center
        };
        box.TextChanged += (_, _) =>
        {
            if (int.TryParse(box.Text, out var parsed))
            {
                changed(Math.Clamp(parsed, minimum, maximum));
            }
        };
        return box;
    }

    private void SetMacroSequence(MacroBinding macro, bool isSequence)
    {
        macro.IsSequence = isSequence;
        RefreshMacroPanel();
        UpdateMacroProfile();
    }

    private void StartMacroTriggerCapture(MacroBinding macro, Button button)
    {
        if (_recordingMacro is not null)
        {
            StopMacroRecording();
            RefreshMacroPanel();
        }

        StopCapture();
        _capturingMacroTrigger = macro;
        _captureButton = button;
        button.Opacity = 0.55;
        StatusText.Text = "マクロを起動するキーまたはマウスボタンを入力してください。Esc でキャンセル。";
    }

    private void StartMacroRecording(MacroBinding macro)
    {
        if (_recordingMacro is not null)
        {
            StopMacroRecording();
        }

        StopCapture();
        macro.Steps.Clear();
        _recordingMacro = macro;
        _recordingMacroKeys.Clear();
        _recordingLastEventTicks = null;
        StatusText.Text = "現在のレイヤーで割り当て済みのキーを入力して記録してください。記録開始時に既存の手順は置き換えられました。";
    }

    private void StopMacroRecording()
    {
        foreach (var (key, target) in _recordingMacroKeys.ToArray())
        {
            _recordingMacroKeys.Remove(key);
            RecordMacroEvent(new MacroStep { Kind = MacroStepKind.Release, Target = target });
        }

        _recordingMacro = null;
        _recordingMacroKeys.Clear();
        _recordingLastEventTicks = null;
        StatusText.Text = "マクロの記録を停止しました。";
    }

    private void RecordMacroEvent(MacroStep step)
    {
        var macro = _recordingMacro;
        if (macro is null || macro.Steps.Count >= 512)
        {
            return;
        }

        var now = Stopwatch.GetTimestamp();
        if (_recordingLastEventTicks is { } previousTicks)
        {
            var elapsedMs = (now - previousTicks) * 1000.0 / Stopwatch.Frequency;
            if (elapsedMs >= 2 && macro.Steps.Count < 511)
            {
                macro.Steps.Add(new MacroStep
                {
                    Kind = MacroStepKind.Delay,
                    DurationMs = Math.Clamp((int)Math.Round(elapsedMs), 1, 60000)
                });
            }
        }

        macro.Steps.Add(step);
        _recordingLastEventTicks = now;
        UpdateMacroProfile();
    }

    private void UpdateMacroProfile()
    {
        _profile.Normalize();
        if (_engine is not null)
        {
            _engine.Profile = _profile;
        }
    }

    private List<MacroBinding> GetSelectedMacroBindings() =>
        _selectedLayer == 0 || _profile.Layers.Count < _selectedLayer
            ? _profile.MacroBindings
            : _profile.Layers[_selectedLayer - 1].MacroBindings;

    private static string GetMacroTriggerName(MacroBinding macro) =>
        macro.TriggerKind == ShiftTriggerKind.Keyboard
            ? KeyNameHelper.VirtualKeyToName(macro.VirtualKey)
            : KeyNameHelper.MouseButtonToName(macro.MouseButton);

    private void PopulatePanel(StackPanel panel, GamepadTarget[] targets)
    {
        panel.Children.Clear();
        foreach (var target in targets)
        {
            var assignBtn = new Button
            {
                Content = CreateTargetGlyph(target),
                Style = (Style)FindResource("TargetGlyphButton"),
                ToolTip = KeyNameHelper.TargetToName(target),
            };
            AutomationProperties.SetName(assignBtn, KeyNameHelper.TargetToName(target));

            var bindingBlock = new TextBlock
            {
                Foreground = new SolidColorBrush(Color.FromRgb(0xC4, 0xCF, 0xDD)),
                Margin = new Thickness(0, 0, 8, 0),
                VerticalAlignment = VerticalAlignment.Center,
                TextWrapping = TextWrapping.Wrap,
                MinHeight = 18,
                Text = GetBindingDisplayText(target)
            };
            _bindingLabels[target] = bindingBlock;

            var removeBtn = new Button
            {
                Content = "×",
                Style = (Style)FindResource("BindBtn"),
                MinWidth = 30,
                ToolTip = "このボタンの割り当てを解除"
            };
            var addBtn = new Button
            {
                Content = "+",
                Style = (Style)FindResource("BindBtn"),
                MinWidth = 30,
                Margin = new Thickness(3, 0, 0, 0),
                ToolTip = "このボタンにキーまたはマウス入力を追加で割り当て"
            };

            var capturedTarget = target;
            assignBtn.Click += (_, _) => StartCapture(capturedTarget, assignBtn);
            addBtn.Click += (_, _) => StartCapture(capturedTarget, assignBtn);
            removeBtn.Click += (_, _) =>
            {
                RemoveBinding(capturedTarget);
                RefreshBindingDisplay(capturedTarget);
                if (_engine is not null)
                {
                    _engine.Profile = _profile;
                }
            };

            var row = new Grid
            {
                Margin = new Thickness(0, 1, 0, 1),
                VerticalAlignment = VerticalAlignment.Center
            };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            Grid.SetColumn(bindingBlock, 1);
            Grid.SetColumn(addBtn, 2);
            Grid.SetColumn(removeBtn, 3);
            row.Children.Add(assignBtn);
            row.Children.Add(bindingBlock);
            row.Children.Add(addBtn);
            row.Children.Add(removeBtn);
            panel.Children.Add(row);
        }
    }

    private static FrameworkElement CreateTargetGlyph(GamepadTarget target)
    {
        var imageName = target switch
        {
            GamepadTarget.ButtonA => "XboxSeriesX_A",
            GamepadTarget.ButtonB => "XboxSeriesX_B",
            GamepadTarget.ButtonX => "XboxSeriesX_X",
            GamepadTarget.ButtonY => "XboxSeriesX_Y",
            GamepadTarget.LeftShoulder => "XboxSeriesX_LB",
            GamepadTarget.RightShoulder => "XboxSeriesX_RB",
            GamepadTarget.LeftTrigger => "XboxSeriesX_LT",
            GamepadTarget.RightTrigger => "XboxSeriesX_RT",
            GamepadTarget.LeftThumb => "XboxSeriesX_Left_Stick_Click",
            GamepadTarget.RightThumb => "XboxSeriesX_Right_Stick_Click",
            GamepadTarget.Start => "XboxSeriesX_Menu",
            GamepadTarget.Back => "XboxSeriesX_View",
            GamepadTarget.DpadUp => "XboxSeriesX_Dpad_Up",
            GamepadTarget.DpadDown => "XboxSeriesX_Dpad_Down",
            GamepadTarget.DpadLeft => "XboxSeriesX_Dpad_Left",
            GamepadTarget.DpadRight => "XboxSeriesX_Dpad_Right",
            GamepadTarget.LeftStickUp or GamepadTarget.LeftStickDown
                or GamepadTarget.LeftStickLeft or GamepadTarget.LeftStickRight => "XboxSeriesX_Left_Stick",
            GamepadTarget.RightStickUp or GamepadTarget.RightStickDown
                or GamepadTarget.RightStickLeft or GamepadTarget.RightStickRight => "XboxSeriesX_Left_Stick",
            _ => null
        };

        if (target == GamepadTarget.Guide)
        {
            var guideIcon = new Border
            {
                Width = 34,
                Height = 34,
                CornerRadius = new CornerRadius(17),
                Background = new SolidColorBrush(Color.FromRgb(0x30, 0x30, 0x30)),
                BorderBrush = new SolidColorBrush(Color.FromRgb(0x66, 0x66, 0x66)),
                BorderThickness = new Thickness(2),
                Child = new Viewbox
                {
                    Width = 21,
                    Height = 21,
                    Child = new WpfPath
                    {
                        Data = Geometry.Parse("M6.43,3.72C6.5,3.66 6.57,3.6 6.62,3.56C8.18,2.55 10,2 12,2C13.88,2 15.64,2.5 17.14,3.42C17.25,3.5 17.54,3.69 17.7,3.88C16.25,2.28 12,5.7 12,5.7C10.5,4.57 9.17,3.8 8.16,3.5C7.31,3.29 6.73,3.5 6.46,3.7M19.34,5.21C19.29,5.16 19.24,5.11 19.2,5.06C18.84,4.66 18.38,4.56 18,4.59C17.61,4.71 15.9,5.32 13.8,7.31C13.8,7.31 16.17,9.61 17.62,11.96C19.07,14.31 19.93,16.16 19.4,18.73C21,16.95 22,14.59 22,12C22,9.38 21,7 19.34,5.21M15.73,12.96C15.08,12.24 14.13,11.21 12.86,9.95C12.59,9.68 12.3,9.4 12,9.1C12,9.1 11.53,9.56 10.93,10.17C10.16,10.94 9.17,11.95 8.61,12.54C7.63,13.59 4.81,16.89 4.65,18.74C4.65,18.74 4,17.28 5.4,13.89C6.3,11.68 9,8.36 10.15,7.28C10.15,7.28 9.12,6.14 7.82,5.35L7.77,5.32C7.14,4.95 6.46,4.66 5.8,4.62C5.13,4.67 4.71,5.16 4.71,5.16C3.03,6.95 2,9.35 2,12A10,10 0 0,0 12,22C14.93,22 17.57,20.74 19.4,18.73C19.4,18.73 19.19,17.4 17.84,15.5C17.53,15.07 16.37,13.69 15.73,12.96Z"),
                        Fill = new SolidColorBrush(Color.FromRgb(0x80, 0xC3, 0x42))
                    }
                }
            };
            guideIcon.ToolTip = KeyNameHelper.TargetToName(target);
            return guideIcon;
        }

        var image = new Image
        {
            Source = LoadTargetGlyphImage(imageName!),
            Stretch = Stretch.Uniform,
            Width = 40,
            Height = 40,
            SnapsToDevicePixels = true,
            ToolTip = KeyNameHelper.TargetToName(target)
        };

        if (target is not (GamepadTarget.LeftStickUp or GamepadTarget.LeftStickDown
            or GamepadTarget.LeftStickLeft or GamepadTarget.LeftStickRight
            or GamepadTarget.RightStickUp or GamepadTarget.RightStickDown
            or GamepadTarget.RightStickLeft or GamepadTarget.RightStickRight))
        {
            return image;
        }

        var direction = target switch
        {
            GamepadTarget.LeftStickUp => "↑",
            GamepadTarget.LeftStickDown => "↓",
            GamepadTarget.LeftStickLeft or GamepadTarget.RightStickLeft => "←",
            GamepadTarget.RightStickUp => "↑",
            GamepadTarget.RightStickDown => "↓",
            GamepadTarget.RightStickRight => "→",
            _ => "→"
        };
        var glyph = new Grid { Width = 40, Height = 40 };
        glyph.Children.Add(image);
        glyph.Children.Add(new Border
        {
            Width = 16,
            Height = 16,
            CornerRadius = new CornerRadius(8),
            Background = new SolidColorBrush(Color.FromRgb(0x22, 0x22, 0x22)),
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Bottom,
            Child = new TextBlock
            {
                Text = direction,
                FontSize = 12,
                FontWeight = FontWeights.Bold,
                TextAlignment = TextAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0)
            }
        });
        return glyph;
    }

    private static BitmapSource LoadTargetGlyphImage(string imageName)
    {
        if (TargetGlyphImages.TryGetValue(imageName, out var cachedImage))
        {
            return cachedImage;
        }

        var image = new BitmapImage();
        image.BeginInit();
        image.UriSource = new Uri($"pack://application:,,,/Assets/XboxButtons/XboxSeriesX/{imageName}.png");
        image.CacheOption = BitmapCacheOption.OnLoad;
        image.EndInit();
        image.Freeze();
        TargetGlyphImages.Add(imageName, image);
        return image;
    }

    // ════════════════════════════════════════════════════════════════
    //  Binding editor — capture input
    // ════════════════════════════════════════════════════════════════

    private void StartCapture(GamepadTarget target, Button btn)
    {
        if (_recordingMacro is not null)
        {
            StopMacroRecording();
        }

        // Cancel any existing capture
        StopCapture();

        _capturingTarget = target;
        _captureButton = btn;
        btn.Opacity = 0.55;
        StatusText.Text = "割り当てるキーまたはマウスボタンを入力してください。Esc でキャンセル。";
    }

    private void StopCapture()
    {
        if (_captureButton is not null)
        {
            _captureButton.Opacity = 1;
        }

        _capturingTarget = null;
        _captureButton = null;
        _capturingLayerTrigger = false;
        _capturingStopBinding = false;
        _capturingLayerSwitchBinding = null;
        _capturingMacroTrigger = null;
        _capturingKeyboardOutputBinding = false;
        _capturingKeyboardOutputSource = true;
        _pendingKeyboardOutputSource = null;
        _editingKeyboardOutputSource = null;
    }

    private void OnWindowPreviewKeyDown(object sender, KeyEventArgs e)
    {
        var sequenceKey = e.Key == Key.System ? e.SystemKey : e.Key;
        var sequenceVirtualKey = KeyInterop.VirtualKeyFromKey(sequenceKey);
        if (sequenceVirtualKey != 0 && RightStickSequence.HandleKeyboardInput(sequenceVirtualKey, true))
        {
            e.Handled = true;
            return;
        }

        if (_capturingStopBinding)
        {
            var stopKey = e.Key == Key.System ? e.SystemKey : e.Key;
            if (stopKey == Key.Escape)
            {
                StopCapture();
                StatusText.Text = "共通停止入力の割り当てをキャンセルしました。";
                e.Handled = true;
                return;
            }

            var virtualKey = KeyInterop.VirtualKeyFromKey(stopKey);
            if (virtualKey != 0)
            {
                AssignGlobalStopInput(ShiftTriggerKind.Keyboard, virtualKey, default);
                StopCapture();
                RefreshGlobalStopBinding();
                if (_engine is not null) _engine.Profile = _profile;
                StatusText.Text = $"全レイヤー共通の停止入力に {KeyNameHelper.VirtualKeyToName(virtualKey)} を割り当てました。";
                e.Handled = true;
            }

            return;
        }

        if (_capturingLayerTrigger)
        {
            var triggerKey = e.Key == Key.System ? e.SystemKey : e.Key;
            if (triggerKey == Key.Escape)
            {
                StopCapture();
                StatusText.Text = "レイヤー切替の割り当てをキャンセルしました。";
                e.Handled = true;
                return;
            }

            var binding = _capturingLayerSwitchBinding;
            if (binding is null)
            {
                StopCapture();
                e.Handled = true;
                return;
            }

            var virtualKey = KeyInterop.VirtualKeyFromKey(triggerKey);
            if (virtualKey == 0)
            {
                return;
            }

            AssignSwitchInput(binding, ShiftTriggerKind.Keyboard, virtualKey, default);
            StopCapture();
            RefreshLayerSwitchAssignment();
            StatusText.Text = $"「{GetLayerDisplayName(binding.TargetLayerIndex)}」への切替に {KeyNameHelper.VirtualKeyToName(virtualKey)} を割り当てました。";
            if (_engine is not null) _engine.Profile = _profile;
            e.Handled = true;
            return;
        }

        if (_capturingKeyboardOutputBinding)
        {
            if (e.IsRepeat)
            {
                e.Handled = true;
                return;
            }

            var capturedKey = e.Key == Key.System ? e.SystemKey : e.Key;
            if (capturedKey == Key.Escape)
            {
                StopCapture();
                StatusText.Text = "キー変換の設定をキャンセルしました。";
                e.Handled = true;
                return;
            }

            var virtualKey = KeyInterop.VirtualKeyFromKey(capturedKey);
            if (virtualKey == 0)
            {
                return;
            }

            if (_capturingKeyboardOutputSource)
            {
                _pendingKeyboardOutputSource = virtualKey;
                _capturingKeyboardOutputSource = false;
                StatusText.Text = $"変換先キーを入力してください（入力元: {KeyNameHelper.VirtualKeyToName(virtualKey)}）。Escでキャンセル。";
            }
            else if (_pendingKeyboardOutputSource is { } sourceKey)
            {
                var outputBindings = GetSelectedKeyboardOutputBindings();
                if (_editingKeyboardOutputSource is { } previousSource)
                {
                    outputBindings.Remove(previousSource);
                }
                outputBindings[sourceKey] = virtualKey;
                outputBindings[sourceKey] = virtualKey;
                StopCapture();
                RefreshKeyboardOutputBindings();
                RefreshAllBindings();
                UpdateMacroProfile();
                StatusText.Text = $"{KeyNameHelper.VirtualKeyToName(sourceKey)} を {KeyNameHelper.VirtualKeyToName(virtualKey)} に変換します。";
            }

            e.Handled = true;
            return;
        }

        if (_capturingMacroTrigger is { } macroTrigger)
        {
            var triggerKey = e.Key == Key.System ? e.SystemKey : e.Key;
            if (triggerKey == Key.Escape)
            {
                StopCapture();
                StatusText.Text = "マクロ入力の割り当てをキャンセルしました。";
                e.Handled = true;
                return;
            }

            var virtualKey = KeyInterop.VirtualKeyFromKey(triggerKey);
            if (virtualKey != 0)
            {
                AssignMacroTrigger(macroTrigger, ShiftTriggerKind.Keyboard, virtualKey, default);
                StopCapture();
                RefreshMacroPanel();
                UpdateMacroProfile();
                StatusText.Text = $"マクロ「{macroTrigger.Name}」に {KeyNameHelper.VirtualKeyToName(virtualKey)} を割り当てました。";
                e.Handled = true;
            }

            return;
        }

        if (_recordingMacro is not null)
        {
            var recordedKey = e.Key == Key.System ? e.SystemKey : e.Key;
            if (recordedKey == Key.Escape)
            {
                StopMacroRecording();
                RefreshMacroPanel();
                e.Handled = true;
                return;
            }

            var virtualKey = KeyInterop.VirtualKeyFromKey(recordedKey);
            if (virtualKey != 0 &&
                GetSelectedKeyboardBindings().TryGetValue(virtualKey, out var recordedTarget) &&
                MacroTargets.Contains(recordedTarget) &&
                !_recordingMacroKeys.ContainsKey(virtualKey))
            {
                _recordingMacroKeys.Add(virtualKey, recordedTarget);
                RecordMacroEvent(new MacroStep { Kind = MacroStepKind.Press, Target = recordedTarget });
                e.Handled = true;
            }

            return;
        }

        if (_capturingTarget is null)
        {
            return;
        }

        var key = e.Key == Key.System ? e.SystemKey : e.Key;

        // Escape cancels capture
        if (key == Key.Escape)
        {
            StopCapture();
            StatusText.Text = "割り当てをキャンセルしました。";
            e.Handled = true;
            return;
        }

        var vk = KeyInterop.VirtualKeyFromKey(key);
        if (vk == 0)
        {
            return;
        }

        var target = _capturingTarget.Value;
        AssignKeyboardBinding(vk, target);
        StopCapture();
        RefreshAllBindings();
        StatusText.Text = $"「{KeyNameHelper.TargetToName(target)}」に {KeyNameHelper.VirtualKeyToName(vk)} を割り当てました。";
        if (_engine is not null)
        {
            _engine.Profile = _profile;
        }

        e.Handled = true;
    }

    private void OnWindowPreviewKeyUp(object sender, KeyEventArgs e)
    {
        var sequenceKey = e.Key == Key.System ? e.SystemKey : e.Key;
        var sequenceVirtualKey = KeyInterop.VirtualKeyFromKey(sequenceKey);
        if (sequenceVirtualKey != 0 && RightStickSequence.HandleKeyboardInput(sequenceVirtualKey, false))
        {
            e.Handled = true;
            return;
        }

        if (_recordingMacro is null)
        {
            return;
        }

        var key = e.Key == Key.System ? e.SystemKey : e.Key;
        var virtualKey = KeyInterop.VirtualKeyFromKey(key);
        if (_recordingMacroKeys.Remove(virtualKey, out var target))
        {
            RecordMacroEvent(new MacroStep { Kind = MacroStepKind.Release, Target = target });
            e.Handled = true;
        }
    }

    private void OnWindowPreviewMouseDown(object sender, MouseButtonEventArgs e)
    {
        if (_capture?.DeviceDetectionMode == true && _capture.LastMouseDevice is { } detectedDevice)
        {
            OnMouseDeviceClicked(detectedDevice);
            e.Handled = true;
            return;
        }

        if (_capturingStopBinding)
        {
            var stopButton = e.ChangedButton switch
            {
                System.Windows.Input.MouseButton.Left => CoreMouseButton.Left,
                System.Windows.Input.MouseButton.Right => CoreMouseButton.Right,
                System.Windows.Input.MouseButton.Middle => CoreMouseButton.Middle,
                System.Windows.Input.MouseButton.XButton1 => CoreMouseButton.X1,
                System.Windows.Input.MouseButton.XButton2 => CoreMouseButton.X2,
                _ => (CoreMouseButton?)null
            };
            if (stopButton is not null)
            {
                AssignGlobalStopInput(ShiftTriggerKind.Mouse, 0, stopButton.Value);
                StopCapture();
                RefreshGlobalStopBinding();
                if (_engine is not null) _engine.Profile = _profile;
                StatusText.Text = $"全レイヤー共通の停止入力に {KeyNameHelper.MouseButtonToName(stopButton.Value)} を割り当てました。";
                e.Handled = true;
            }

            return;
        }

        if (_capturingLayerTrigger)
        {
            var triggerButton = e.ChangedButton switch
            {
                System.Windows.Input.MouseButton.Left => CoreMouseButton.Left,
                System.Windows.Input.MouseButton.Right => CoreMouseButton.Right,
                System.Windows.Input.MouseButton.Middle => CoreMouseButton.Middle,
                System.Windows.Input.MouseButton.XButton1 => CoreMouseButton.X1,
                System.Windows.Input.MouseButton.XButton2 => CoreMouseButton.X2,
                _ => (CoreMouseButton?)null
            };
            if (triggerButton is not null)
            {
                var binding = _capturingLayerSwitchBinding;
                if (binding is null)
                {
                    StopCapture();
                    e.Handled = true;
                    return;
                }

                AssignSwitchInput(binding, ShiftTriggerKind.Mouse, 0, triggerButton.Value);
                StopCapture();
                RefreshLayerSwitchAssignment();
                StatusText.Text = $"「{GetLayerDisplayName(binding.TargetLayerIndex)}」への切替に {KeyNameHelper.MouseButtonToName(triggerButton.Value)} を割り当てました。";
                if (_engine is not null) _engine.Profile = _profile;
                e.Handled = true;
            }
            return;
        }

        if (_capturingMacroTrigger is { } macroTrigger)
        {
            var triggerButton = e.ChangedButton switch
            {
                System.Windows.Input.MouseButton.Left => CoreMouseButton.Left,
                System.Windows.Input.MouseButton.Right => CoreMouseButton.Right,
                System.Windows.Input.MouseButton.Middle => CoreMouseButton.Middle,
                System.Windows.Input.MouseButton.XButton1 => CoreMouseButton.X1,
                System.Windows.Input.MouseButton.XButton2 => CoreMouseButton.X2,
                _ => (CoreMouseButton?)null
            };
            if (triggerButton is not null)
            {
                AssignMacroTrigger(macroTrigger, ShiftTriggerKind.Mouse, 0, triggerButton.Value);
                StopCapture();
                RefreshMacroPanel();
                UpdateMacroProfile();
                StatusText.Text = $"マクロ「{macroTrigger.Name}」に {KeyNameHelper.MouseButtonToName(triggerButton.Value)} を割り当てました。";
                e.Handled = true;
            }

            return;
        }

        if (_capturingTarget is null)
        {
            return;
        }

        CoreMouseButton? mb = e.ChangedButton switch
        {
            System.Windows.Input.MouseButton.Left => CoreMouseButton.Left,
            System.Windows.Input.MouseButton.Right => CoreMouseButton.Right,
            System.Windows.Input.MouseButton.Middle => CoreMouseButton.Middle,
            System.Windows.Input.MouseButton.XButton1 => CoreMouseButton.X1,
            System.Windows.Input.MouseButton.XButton2 => CoreMouseButton.X2,
            _ => null
        };

        if (mb is null)
        {
            return;
        }

        var target = _capturingTarget.Value;
        AssignMouseBinding(mb.Value, target);
        StopCapture();
        RefreshAllBindings();
        StatusText.Text = $"「{KeyNameHelper.TargetToName(target)}」に {KeyNameHelper.MouseButtonToName(mb.Value)} を割り当てました。";
        if (_engine is not null)
        {
            _engine.Profile = _profile;
        }

        e.Handled = true;
    }

    // ════════════════════════════════════════════════════════════════
    //  Binding editor — assign / remove / refresh
    // ════════════════════════════════════════════════════════════════

    private void AssignKeyboardBinding(int vk, GamepadTarget target)
    {
        var keyboardBindings = GetSelectedKeyboardBindings();
        var additionalBindings = GetSelectedAdditionalKeyboardBindings();
        if (keyboardBindings.TryGetValue(vk, out var existingTarget))
        {
            if (existingTarget != target)
            {
                if (!additionalBindings.TryGetValue(vk, out var additionalTargets))
                {
                    additionalTargets = [];
                    additionalBindings[vk] = additionalTargets;
                }

                if (!additionalTargets.Contains(target))
                {
                    additionalTargets.Add(target);
                }
            }
        }
        else
        {
            keyboardBindings[vk] = target;
            if (additionalBindings.TryGetValue(vk, out var additionalTargets))
            {
                additionalTargets.Remove(target);
                if (additionalTargets.Count == 0)
                {
                    additionalBindings.Remove(vk);
                }
            }
        }

        GetSelectedKeyboardOutputBindings().Remove(vk);
    }

    private void AssignMouseBinding(CoreMouseButton mb, GamepadTarget target)
    {
        var bindings = GetSelectedMouseBindings();
        var additionalBindings = GetSelectedAdditionalMouseBindings();
        if (bindings.TryGetValue(mb, out var existingTarget))
        {
            if (existingTarget != target)
            {
                if (!additionalBindings.TryGetValue(mb, out var additionalTargets))
                {
                    additionalTargets = [];
                    additionalBindings[mb] = additionalTargets;
                }

                if (!additionalTargets.Contains(target))
                {
                    additionalTargets.Add(target);
                }
            }
        }
        else
        {
            bindings[mb] = target;
            if (additionalBindings.TryGetValue(mb, out var additionalTargets))
            {
                additionalTargets.Remove(target);
                if (additionalTargets.Count == 0)
                {
                    additionalBindings.Remove(mb);
                }
            }
        }
    }

    private void RemoveBinding(GamepadTarget target)
    {
        var keyboardBindings = GetSelectedKeyboardBindings();
        var mouseBindings = GetSelectedMouseBindings();
        var keysToRemove = keyboardBindings
            .Where(kvp => kvp.Value == target)
            .Select(kvp => kvp.Key)
            .ToList();
        foreach (var k in keysToRemove)
        {
            var additionalBindings = GetSelectedAdditionalKeyboardBindings();
            if (additionalBindings.TryGetValue(k, out var additionalTargets) && additionalTargets.Count > 0)
            {
                keyboardBindings[k] = additionalTargets[0];
                additionalTargets.RemoveAt(0);
                if (additionalTargets.Count == 0)
                {
                    additionalBindings.Remove(k);
                }
            }
            else
            {
                keyboardBindings.Remove(k);
            }
        }

        var additionalKeyboardBindings = GetSelectedAdditionalKeyboardBindings();
        foreach (var (key, targets) in additionalKeyboardBindings.ToArray())
        {
            targets.RemoveAll(additionalTarget => additionalTarget == target);
            if (targets.Count == 0)
            {
                additionalKeyboardBindings.Remove(key);
            }
        }

        var additionalMouseBindings = GetSelectedAdditionalMouseBindings();
        foreach (var (button, targets) in additionalMouseBindings.ToArray())
        {
            targets.RemoveAll(additionalTarget => additionalTarget == target);
            if (targets.Count == 0)
            {
                additionalMouseBindings.Remove(button);
            }
        }

        var mouseToRemove = mouseBindings
            .Where(kvp => kvp.Value == target)
            .Select(kvp => kvp.Key)
            .ToList();
        foreach (var button in mouseToRemove)
        {
            if (additionalMouseBindings.TryGetValue(button, out var additionalTargets) && additionalTargets.Count > 0)
            {
                mouseBindings[button] = additionalTargets[0];
                additionalTargets.RemoveAt(0);
                if (additionalTargets.Count == 0)
                {
                    additionalMouseBindings.Remove(button);
                }
            }
            else
            {
                mouseBindings.Remove(button);
            }
        }

    }

    private string GetBindingDisplayText(GamepadTarget target)
    {
        var parts = new List<string>();
        foreach (var kvp in GetSelectedKeyboardBindings())
        {
            if (kvp.Value == target)
            {
                parts.Add(KeyNameHelper.VirtualKeyToName(kvp.Key));
            }
        }

        foreach (var (key, targets) in GetSelectedAdditionalKeyboardBindings())
        {
            if (targets.Contains(target))
            {
                parts.Add(KeyNameHelper.VirtualKeyToName(key));
            }
        }

        foreach (var kvp in GetSelectedMouseBindings())
        {
            if (kvp.Value == target)
            {
                parts.Add(KeyNameHelper.MouseButtonToName(kvp.Key));
            }
        }

        foreach (var (button, targets) in GetSelectedAdditionalMouseBindings())
        {
            if (targets.Contains(target))
            {
                parts.Add(KeyNameHelper.MouseButtonToName(button));
            }
        }

        return parts.Count == 0 ? "未設定" : string.Join(", ", parts);
    }

    private Dictionary<int, GamepadTarget> GetSelectedKeyboardBindings()
    {
        return _selectedLayer == 0 || _profile.Layers.Count < _selectedLayer
            ? _profile.KeyboardBindings
            : _profile.Layers[_selectedLayer - 1].KeyboardBindings;
    }

    private Dictionary<int, int> GetSelectedKeyboardOutputBindings() =>
        _selectedLayer == 0 || _profile.Layers.Count < _selectedLayer
            ? _profile.KeyboardOutputBindings
            : _profile.Layers[_selectedLayer - 1].KeyboardOutputBindings;

    private Dictionary<int, List<GamepadTarget>> GetSelectedAdditionalKeyboardBindings() =>
        _selectedLayer == 0 || _profile.Layers.Count < _selectedLayer
            ? _profile.AdditionalKeyboardBindings
            : _profile.Layers[_selectedLayer - 1].AdditionalKeyboardBindings;

    private Dictionary<CoreMouseButton, GamepadTarget> GetSelectedMouseBindings()
    {
        return _selectedLayer == 0 || _profile.Layers.Count < _selectedLayer
            ? _profile.MouseBindings
            : _profile.Layers[_selectedLayer - 1].MouseBindings;
    }

    private Dictionary<CoreMouseButton, List<GamepadTarget>> GetSelectedAdditionalMouseBindings() =>
        _selectedLayer == 0 || _profile.Layers.Count < _selectedLayer
            ? _profile.AdditionalMouseBindings
            : _profile.Layers[_selectedLayer - 1].AdditionalMouseBindings;

    private void AssignSwitchInput(
        LayerSwitchBinding target,
        ShiftTriggerKind kind,
        int virtualKey,
        CoreMouseButton mouseButton)
    {
        var sourceBindings = _profile.BaseLayerSwitchBindings.Contains(target)
            ? _profile.BaseLayerSwitchBindings
            : _profile.Layers.Select(layer => layer.SwitchBindings).FirstOrDefault(bindings => bindings.Contains(target));
        if (sourceBindings is null)
        {
            throw new InvalidOperationException("切替割り当てが見つかりません。");
        }

        sourceBindings.RemoveAll(binding =>
            !ReferenceEquals(binding, target) && binding.InputAssigned && binding.Kind == kind &&
            (kind == ShiftTriggerKind.Keyboard
                ? binding.VirtualKey == virtualKey
                : binding.MouseButton == mouseButton));
        target.Kind = kind;
        target.VirtualKey = virtualKey;
        target.MouseButton = mouseButton;
        target.InputAssigned = true;
    }

    private void AssignMacroTrigger(
        MacroBinding target,
        ShiftTriggerKind kind,
        int virtualKey,
        CoreMouseButton mouseButton)
    {
        foreach (var existing in GetSelectedMacroBindings())
        {
            if (ReferenceEquals(existing, target))
            {
                continue;
            }

            if (existing.InputAssigned && existing.TriggerKind == kind &&
                (kind == ShiftTriggerKind.Keyboard
                    ? existing.VirtualKey == virtualKey
                    : existing.MouseButton == mouseButton))
            {
                existing.InputAssigned = false;
            }
        }

        target.TriggerKind = kind;
        target.VirtualKey = virtualKey;
        target.MouseButton = mouseButton;
        target.InputAssigned = true;
    }

    private void AssignGlobalStopInput(ShiftTriggerKind kind, int virtualKey, CoreMouseButton mouseButton)
    {
        var binding = _profile.GlobalStopBinding;
        binding.Kind = kind;
        binding.VirtualKey = virtualKey;
        binding.MouseButton = mouseButton;
        binding.InputAssigned = true;
    }

    private string GetLayerDisplayName(int targetLayerIndex) =>
        targetLayerIndex == 0 ? "基本レイヤー" : _profile.Layers[targetLayerIndex - 1].Name;

    private void RefreshBindingDisplay(GamepadTarget target)
    {
        if (_bindingLabels.TryGetValue(target, out var block))
        {
            block.Text = GetBindingDisplayText(target);
        }
    }

    private void RefreshAllBindings()
    {
        foreach (var target in _bindingLabels.Keys)
        {
            RefreshBindingDisplay(target);
        }
    }

    // ════════════════════════════════════════════════════════════════
    //  Lifecycle
    // ════════════════════════════════════════════════════════════════

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        _hwndSource = (HwndSource?)PresentationSource.FromVisual(this);
        _hwndSource?.AddHook(WindowMessageHook);
        _capture?.RegisterRawInput(_hwndSource?.Handle ?? IntPtr.Zero);
    }

    private IntPtr WindowMessageHook(
        IntPtr hwnd,
        int message,
        IntPtr wParam,
        IntPtr lParam,
        ref bool handled)
    {
        if (_capture?.HandleWindowMessage(message, lParam) == true)
        {
            handled = true;
        }

        return IntPtr.Zero;
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        _rtStatusOverlay.Close();
        RightStickSequence.StopForConversionShutdown();
        RecoilAnalysis.StopMediaPlayback();
        try
        {
            AimmyControl.Shutdown();
        }
        catch (Exception ex)
        {
            AppLog.Error("Aimmyの終了処理に失敗しました", ex);
        }

        _geminiGenerationCancellation?.Cancel();
        _geminiGenerationCancellation?.Dispose();
        _backgroundSettingsSaveTimer?.Stop();
        _sequenceSettingsSaveTimer?.Stop();
        _toggleTimer.Stop();
        _hwndSource?.RemoveHook(WindowMessageHook);
        if (_capture is not null)
        {
            _capture.DeviceDetectionMode = false;
        }
        _driver.SetMode(capture: false);
        _capture?.Dispose();
        _engine?.Dispose();
        TrigBridge.Shared.Close();
        _driver.Dispose();
        try
        {
            SaveActivePreset(saveLegacyProfile: true);
        }
        catch (Exception ex)
        {
            AppLog.Error("終了時のプリセット保存に失敗しました", ex);
        }

        try
        {
            RightStickSequence.SaveSettingsTo(_appSettings);
            RightStickJitter.SaveSettingsTo(_appSettings);
            RecoilAnalysis.SaveSettingsTo(_appSettings);
            PadBridgeAppSettingsStore.Save(_appSettingsPath, _appSettings);
        }
        catch (Exception ex)
        {
            AppLog.Error("終了時のアプリ設定保存に失敗しました", ex);
        }
    }
}
