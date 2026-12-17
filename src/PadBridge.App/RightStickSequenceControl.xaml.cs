using System.Collections.ObjectModel;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Threading;
using PadBridge.Core.Input;
using PadBridge.Core.Mapping;

namespace PadBridge.App;

public partial class RightStickSequenceControl : UserControl
{
    private const int MaximumSteps = 128;
    private const int MaximumScopeProfiles = 12;
    private const int DefaultScopeRecognitionIntervalSeconds = 5;
    private const int MinimumScopeRecognitionIntervalSeconds = 1;
    private const int MaximumScopeRecognitionIntervalSeconds = 60;
    private const int MaximumTransientOcrMisses = 4;
    private const int MaximumTransientColorReadFailures = 4;
    private const int RequiredStableColorObservations = 4;
    private const double MaximumStepDurationSeconds = 60;
    private const int MaximumColorMatchChannelTolerance = 64;
    private const int OcrRegionHotKeyId = 0x5042;
    private const int ColorPickHotKeyId = 0x5043;
    private const int ScopeRegionHotKeyId = 0x5044;
    private const uint ModNoRepeat = 0x4000;
    private const uint VirtualKeyF8 = 0x77;
    private const int HotKeyMessage = 0x0312;
    private static readonly DirectionOption[] AvailableDirections =
    [
        new("Up", "上", 0, 1),
        new("Down", "下", 0, -1),
        new("Left", "左", -1, 0),
        new("Right", "右", 1, 0),
        new("UpLeft", "左上", -0.70710678f, 0.70710678f),
        new("UpRight", "右上", 0.70710678f, 0.70710678f),
        new("DownLeft", "左下", -0.70710678f, -0.70710678f),
        new("DownRight", "右下", 0.70710678f, -0.70710678f)
    ];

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
    public static IReadOnlyList<DirectionOption> DirectionOptionsStatic { get; } =
        Array.AsReadOnly(AvailableDirections);

    private readonly DispatcherTimer _playbackTimer;
    private readonly DispatcherTimer _weaponOcrTimer;
    private readonly DispatcherTimer _colorSampleTimer;
    private readonly Stopwatch _playbackClock = new();
    private readonly ObservableCollection<RightStickSequencePresetSettings> _presets = new();
    public ObservableCollection<RightStickColorReductionRuleSettings> ColorReductionRules { get; } = new();
    public ObservableCollection<string> SharedColorMonitorColors { get; } = new();
    public ObservableCollection<RightStickScopeReductionProfileSettings> ScopeReductionProfiles { get; } = new();
    public ObservableCollection<int> SequenceStepNumbers { get; } = new();
    private readonly List<GamepadTarget> _gamepadTriggerButtons = new();
    private readonly HashSet<GamepadTarget> _pressedTriggerGamepadButtons = new();
    private WeaponNameOcrService? _weaponNameOcrService;
    private string _activePresetId = string.Empty;
    private string _lastWeaponObservation = string.Empty;
    private int _sameWeaponObservationCount;
    private int _consecutiveOcrMisses;
    private bool _weaponPresetUnmatched;
    private bool _weaponOcrUnavailable;
    private string _unmatchedWeaponName = string.Empty;
    private float _mouseRightStickVerticalDeadzonePercent;
    private float _sequenceRtReductionPercent;
    private float _sequenceRtVerticalDeadzonePercent;
    private int _ocrGeneration;
    private bool _ocrRecognitionRunning;
    private bool _weaponOcrReady;
    private bool _waitingForOcrRegionHotKey;
    private bool _waitingForColorPickHotKey;
    private bool _addingSharedColor;
    private bool _waitingForScopeRegionHotKey;
    private HwndSource? _hotKeySource;
    private IntPtr _hotKeyWindowHandle;
    private readonly HashSet<int> _matchedColorArgbValues = new();
    private HashSet<int> _pendingColorArgbValues = new();
    private int _consecutiveColorMatchObservations;
    private int _consecutiveColorReadFailures;
    private RightStickScopeReductionProfileSettings? _matchedScopeProfile;
    private double _scopeConfidence;
    private bool _scopeAmbiguous;
    private bool _scopeMismatchConfirmed;
    private bool _scopeRecognitionRunning;
    private int _scopeRecognitionGeneration;
    private int _scopeRecognitionIntervalSeconds = DefaultScopeRecognitionIntervalSeconds;
    private long _lastScopeRecognitionTimestamp;
    private string _scopeReadError = string.Empty;
    private bool _colorReadFailed;
    private float _activeHorizontalReductionPercent;
    private float _activeVerticalReductionPercent;
    private double _ocrRegionXPercent = 75;
    private double _ocrRegionYPercent = 75;
    private double _ocrRegionWidthPercent = 25;
    private double _ocrRegionHeightPercent = 25;
    private bool _colorSampleLocationSet;
    private double _colorSampleXPercent = 50;
    private double _colorSampleYPercent = 50;
    private bool _scopeRegionSet;
    private double _scopeRegionXPercent = 50;
    private double _scopeRegionYPercent = 50;
    private double _scopeRegionWidthPercent = 5;
    private double _scopeRegionHeightPercent = 5;
    private readonly List<int> _keyboardTriggerVirtualKeys = new();
    private readonly HashSet<int> _pressedTriggerVirtualKeys = new();
    private bool _capturingKeyboardKey;
    private bool _keyboardTriggerDown;
    private bool _gamepadTriggerDown;
    private bool _suppressTriggersUntilRelease;
    private bool _playbackActive;
    private bool _selectingColorMonitorLocation;
    private TimedVectorStep[] _activeSteps = [];
    private int _currentStep;
    private double _currentStepStart;
    private Func<bool>? _canPlayback;
    private InputSnapshot? _snapshot;
    private bool _loadingSettings;

    public RightStickSequenceControl()
    {
        _loadingSettings = true;
        InitializeComponent();
        AddHandler(
            Keyboard.PreviewKeyDownEvent,
            new KeyEventHandler(OnSettingsPreviewKeyDown),
            handledEventsToo: true);
        ColorMatchStrictnessSlider.ValueChanged += OnColorMatchStrictnessChanged;
        UpdateColorMatchStrictnessText();
        DataContext = this;
        foreach (var (target, label) in AvailableGamepadButtons)
        {
            GamepadButtonSelector.Items.Add(new ComboBoxItem { Content = label, Tag = target.ToString() });
        }

        _playbackTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(8) };
        _playbackTimer.Tick += OnPlaybackTick;
        _weaponOcrTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(500) };
        _weaponOcrTimer.Tick += OnWeaponOcrTimerTick;
        _colorSampleTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(100) };
        _colorSampleTimer.Tick += OnColorSampleTimerTick;
        ColorMonitoringModeSelector.SelectedValue = "PlaybackOnly";
        UpdateScopeRegionText();
        ScopeRecognitionIntervalTextBox.Text = _scopeRecognitionIntervalSeconds.ToString(
            System.Globalization.CultureInfo.InvariantCulture);
        PresetSelector.ItemsSource = _presets;
        TriggerTypeSelector.SelectedIndex = 0;
        PlaybackModeSelector.SelectedIndex = 0;
        GamepadButtonSelector.SelectedIndex = 0;
        RefreshTriggerControls();
        _loadingSettings = false;
        UpdateSequenceEnabledState();
    }

    public ObservableCollection<RightStickSequenceStepSettings> Steps { get; } = new();
    public event EventHandler? SettingsChanged;
    public event Action<bool>? UiCaptureSuspensionChanged;

    public void ConfigurePlayback(InputSnapshot snapshot, Func<bool> canPlayback)
    {
        _snapshot = snapshot;
        _canPlayback = canPlayback;
        UpdateSequenceMouseRightStickVerticalDeadzone();
        UpdateUnmatchedPresetRightStickControl();
        UpdateWeaponOcrTimer();
        UpdateColorMonitoring();
    }

    private void LoadSteps(IEnumerable<RightStickSequenceStepSettings>? source, float fallbackStrength)
    {
        Steps.Clear();
        foreach (var step in (source ?? []).Take(MaximumSteps))
        {
            Steps.Add(CreateStep(step, fallbackStrength));
        }
    }

    private static List<RightStickSequenceStepSettings> CopySteps(
        IEnumerable<RightStickSequenceStepSettings>? source) =>
        (source ?? [])
        .Take(MaximumSteps)
        .Select(step => CreateStep(step, 50))
        .ToList();

    private static RightStickSequenceStepSettings CreateStep(
        RightStickSequenceStepSettings step,
        float fallbackStrength)
    {
        var direction = AvailableDirections.Any(item => item.Value == step.Direction)
            ? step.Direction
            : "DownRight";
        var duration = double.IsFinite(step.DurationSeconds)
            ? Math.Clamp(step.DurationSeconds, 0.01, MaximumStepDurationSeconds)
            : 0.5;
        var horizontal = ResolveStrength(step.HorizontalStrengthPercent, step.StrengthPercent, fallbackStrength);
        var vertical = ResolveStrength(step.VerticalStrengthPercent, step.StrengthPercent, fallbackStrength);
        return new RightStickSequenceStepSettings
        {
            Direction = direction,
            DurationSeconds = duration,
            StrengthPercent = (horizontal + vertical) / 2,
            HorizontalStrengthPercent = horizontal,
            VerticalStrengthPercent = vertical
        };
    }

    private void LoadPresetIntoEditor(RightStickSequencePresetSettings preset)
    {
        LoadSteps(preset.Steps, 50);
        PresetNameTextBox.Text = preset.Name;
        PresetWeaponNameTextBox.Text = string.Join("、", GetPresetWeaponNames(preset));
        PartialWeaponNameMatchCheckBox.IsChecked = preset.PartialWeaponNameMatch;
        UpdateStepIndices();
        StepsGrid.SelectedItem = Steps.FirstOrDefault();
    }

    private void CapturePresetConfiguration(RightStickSequencePresetSettings preset)
    {
        preset.ConfigurationVersion = 1;
        preset.PartialWeaponNameMatch = PartialWeaponNameMatchCheckBox.IsChecked == true;
        preset.RandomizeSteps = RandomizeSequenceStepsCheckBox.IsChecked == true;
        preset.MouseRightStickVerticalDeadzonePercent = _mouseRightStickVerticalDeadzonePercent;
        preset.MouseRightStickRtReductionPercent = _sequenceRtReductionPercent;
        preset.MouseRightStickRtVerticalDeadzonePercent = _sequenceRtVerticalDeadzonePercent;
        preset.ColorReductionEnabled = IsColorReductionEnabled;
        preset.ColorMonitoringMode = SelectedColorMonitoringMode;
        preset.ColorReductionRules = ColorReductionRules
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
        preset.ScopeReductionEnabled = IsScopeReductionEnabled;
        preset.RequiresScopeMatch = IsScopeMatchRequired;
        preset.ScopeMonitoringMode = SelectedScopeMonitoringMode;
        preset.ScopeRecognitionIntervalSeconds = _scopeRecognitionIntervalSeconds;
        preset.ScopeRegionSet = _scopeRegionSet;
        preset.ScopeRegionXPercent = _scopeRegionXPercent;
        preset.ScopeRegionYPercent = _scopeRegionYPercent;
        preset.ScopeRegionWidthPercent = _scopeRegionWidthPercent;
        preset.ScopeRegionHeightPercent = _scopeRegionHeightPercent;
        preset.ScopeReductionProfiles = ScopeReductionProfiles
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
    }

    private void ApplyPresetConfiguration(RightStickSequencePresetSettings preset)
    {
        _mouseRightStickVerticalDeadzonePercent =
            float.IsFinite(preset.MouseRightStickVerticalDeadzonePercent)
                ? Math.Clamp(preset.MouseRightStickVerticalDeadzonePercent, 0f, 99f)
                : 0f;
        SequenceMouseRightStickVerticalDeadzoneTextBox.Text =
            _mouseRightStickVerticalDeadzonePercent.ToString(
                "0.##", System.Globalization.CultureInfo.InvariantCulture);
        UpdateSequenceMouseRightStickVerticalDeadzone();
        _sequenceRtReductionPercent =
            float.IsFinite(preset.MouseRightStickRtReductionPercent)
                ? Math.Clamp(preset.MouseRightStickRtReductionPercent, 0f, 100f)
                : 0f;
        SequenceRtReductionTextBox.Text =
            _sequenceRtReductionPercent.ToString(
                "0.##", System.Globalization.CultureInfo.InvariantCulture);
        UpdateSequenceRightStickRtReduction();
        _sequenceRtVerticalDeadzonePercent =
            float.IsFinite(preset.MouseRightStickRtVerticalDeadzonePercent)
                ? Math.Clamp(preset.MouseRightStickRtVerticalDeadzonePercent, 0f, 99f)
                : 0f;
        SequenceRtVerticalDeadzoneTextBox.Text =
            _sequenceRtVerticalDeadzonePercent.ToString(
                "0.##", System.Globalization.CultureInfo.InvariantCulture);
        UpdateSequenceRightStickRtVerticalDeadzone();
        ColorReductionEnabledCheckBox.IsChecked = preset.ColorReductionEnabled;
        ColorMonitoringModeSelector.SelectedValue =
            preset.ColorMonitoringMode is "Always" ? "Always" : "PlaybackOnly";
        ColorReductionRules.Clear();
        foreach (var rule in (preset.ColorReductionRules ?? new()).Take(64))
        {
            var steps = (rule.StepReductions ?? new())
                .Where(step => step.StepNumber is > 0 and <= MaximumSteps &&
                               float.IsFinite(step.HorizontalReductionPercent) &&
                               step.HorizontalReductionPercent is >= 0 and <= 100 &&
                               float.IsFinite(step.VerticalReductionPercent) &&
                               step.VerticalReductionPercent is >= 0 and <= 100)
                .GroupBy(step => step.StepNumber)
                .Select(group => group.Last())
                .OrderBy(step => step.StepNumber)
                .ToList();
            ColorReductionRules.Add(new RightStickColorReductionRuleSettings
            {
                ColorHex = string.IsNullOrWhiteSpace(rule.ColorHex) ? "#00FF00" : rule.ColorHex,
                VerticalReductionPercent = 0,
                MonitorLocationSet = false,
                MonitorXPercent = 50,
                MonitorYPercent = 50,
                StepReductions = steps,
                SelectedStepNumber = 1,
                SelectedStepReductionPercent = steps.FirstOrDefault(step => step.StepNumber == 1)?.VerticalReductionPercent ?? 0,
                SelectedStepHorizontalReductionPercent = steps.FirstOrDefault(step => step.StepNumber == 1)?.HorizontalReductionPercent ?? 0
            });
        }

        ScopeReductionEnabledCheckBox.IsChecked = preset.ScopeReductionEnabled;
        SequenceRequiresScopeMatchCheckBox.IsChecked = preset.RequiresScopeMatch;
        ScopeMonitoringModeSelector.SelectedValue =
            preset.ScopeMonitoringMode is "Always" ? "Always" : "WeaponRecognized";
        _scopeRecognitionIntervalSeconds = Math.Clamp(
            preset.ScopeRecognitionIntervalSeconds,
            MinimumScopeRecognitionIntervalSeconds,
            MaximumScopeRecognitionIntervalSeconds);
        ScopeRecognitionIntervalTextBox.Text = _scopeRecognitionIntervalSeconds.ToString(
            System.Globalization.CultureInfo.InvariantCulture);
        _scopeRegionSet = preset.ScopeRegionSet;
        _scopeRegionXPercent = Math.Min(ClampOcrPosition(preset.ScopeRegionXPercent, 50), 99.99);
        _scopeRegionYPercent = Math.Min(ClampOcrPosition(preset.ScopeRegionYPercent, 50), 99.99);
        _scopeRegionWidthPercent = Math.Min(
            ClampOcrSize(preset.ScopeRegionWidthPercent, 5),
            100 - _scopeRegionXPercent);
        _scopeRegionHeightPercent = Math.Min(
            ClampOcrSize(preset.ScopeRegionHeightPercent, 5),
            100 - _scopeRegionYPercent);
        UpdateScopeRegionText();
        ScopeReductionProfiles.Clear();
        foreach (var profile in (preset.ScopeReductionProfiles ?? new()).Take(MaximumScopeProfiles))
        {
            var steps = (profile.StepReductions ?? new())
                .Where(step => step.StepNumber is > 0 and <= MaximumSteps &&
                               float.IsFinite(step.HorizontalReductionPercent) &&
                               step.HorizontalReductionPercent is >= 0 and <= 100 &&
                               float.IsFinite(step.VerticalReductionPercent) &&
                               step.VerticalReductionPercent is >= 0 and <= 100)
                .GroupBy(step => step.StepNumber)
                .Select(group => group.Last())
                .OrderBy(step => step.StepNumber)
                .ToList();
            ScopeReductionProfiles.Add(new RightStickScopeReductionProfileSettings
            {
                Name = string.IsNullOrWhiteSpace(profile.Name)
                    ? $"倍率 {ScopeReductionProfiles.Count + 1}"
                    : profile.Name.Trim(),
                ShapeTemplateData = profile.ShapeTemplateData is { Length: 1024 }
                    ? profile.ShapeTemplateData.ToArray()
                    : [],
                StepReductions = new ObservableCollection<RightStickScopeStepReductionSettings>(steps),
                SelectedStepNumber = 1,
                SelectedStepHorizontalReductionPercent = steps.FirstOrDefault(step => step.StepNumber == 1)?.HorizontalReductionPercent ?? 0,
                SelectedStepVerticalReductionPercent = steps.FirstOrDefault(step => step.StepNumber == 1)?.VerticalReductionPercent ?? 0
            });
        }

        RandomizeSequenceStepsCheckBox.IsChecked = preset.RandomizeSteps;
        _scopeRecognitionGeneration++;
        _matchedScopeProfile = null;
        _scopeMismatchConfirmed = false;
        _scopeConfidence = 0;
        _scopeAmbiguous = false;
        _scopeReadError = string.Empty;
        _lastScopeRecognitionTimestamp = 0;
        RefreshTriggerControls();
        UpdateColorMonitoring();
    }

    private void CommitCurrentPreset()
    {
        var activePreset = _presets.FirstOrDefault(
            preset => string.Equals(preset.Id, _activePresetId, StringComparison.OrdinalIgnoreCase));
        if (activePreset is not null)
        {
            activePreset.Steps = CopySteps(Steps);
            CapturePresetConfiguration(activePreset);
        }
    }

    private void OnPresetSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loadingSettings || PresetSelector.SelectedItem is not RightStickSequencePresetSettings preset)
        {
            return;
        }

        StepsGrid.CommitEdit(DataGridEditingUnit.Cell, true);
        StepsGrid.CommitEdit(DataGridEditingUnit.Row, true);
        CommitCurrentPreset();
        _ocrGeneration++;
        _lastWeaponObservation = string.Empty;
        _sameWeaponObservationCount = 0;
        _weaponOcrUnavailable = false;
        SetWeaponPresetUnmatched(false);
        SetWeaponOcrReady(false);
        StopPlaybackAndResetTriggers("シーケンスプリセットを切り替えました。");
        _activePresetId = preset.Id;
        LoadPresetIntoEditor(preset);
        _loadingSettings = true;
        try
        {
            ApplyPresetConfiguration(preset);
        }
        finally
        {
            _loadingSettings = false;
        }
        SequenceStatusText.Text = $"「{preset.Name}」を読み込みました。";
        RaiseSettingsChanged();
    }

    private void OnColorStepSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (sender is ComboBox { DataContext: RightStickColorReductionRuleSettings rule })
        {
            rule.SelectedStepReductionPercent = rule.StepReductions
                .FirstOrDefault(item => item.StepNumber == rule.SelectedStepNumber)
                ?.VerticalReductionPercent ?? 0;
            rule.SelectedStepHorizontalReductionPercent = rule.StepReductions
                .FirstOrDefault(item => item.StepNumber == rule.SelectedStepNumber)
                ?.HorizontalReductionPercent ?? 0;
        }
    }

    private void OnSavePresetClick(object sender, RoutedEventArgs e)
    {
        var preset = _presets.FirstOrDefault(
            item => string.Equals(item.Id, _activePresetId, StringComparison.OrdinalIgnoreCase));
        if (preset is null)
        {
            SequenceStatusText.Text = "保存するシーケンスプリセットを選択してください。";
            return;
        }

        var name = PresetNameTextBox.Text.Trim();
        var weaponNames = ParseWeaponNameAliases(PresetWeaponNameTextBox.Text);
        if (!ValidatePresetDetails(name, weaponNames, preset.Id))
        {
            return;
        }

        StepsGrid.CommitEdit(DataGridEditingUnit.Cell, true);
        StepsGrid.CommitEdit(DataGridEditingUnit.Row, true);
        preset.Name = name;
        SetPresetWeaponNames(preset, weaponNames);
        preset.Steps = CopySteps(Steps);
        CapturePresetConfiguration(preset);
        _ocrGeneration++;
        _lastWeaponObservation = string.Empty;
        _sameWeaponObservationCount = 0;
        PresetSelector.Items.Refresh();
        RaiseSettingsChanged();
        SequenceStatusText.Text = $"「{preset.Name}」を保存しました。";
    }

    private void OnPartialWeaponNameMatchChanged(object sender, RoutedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        var preset = _presets.FirstOrDefault(
            item => string.Equals(item.Id, _activePresetId, StringComparison.OrdinalIgnoreCase));
        var partialMatchEnabled = PartialWeaponNameMatchCheckBox.IsChecked == true;
        if (preset is not null && preset.PartialWeaponNameMatch != partialMatchEnabled)
        {
            preset.PartialWeaponNameMatch = partialMatchEnabled;
            RaiseSettingsChanged();
        }
    }

    private void OnSavePresetAsClick(object sender, RoutedEventArgs e)
    {
        var name = PresetNameTextBox.Text.Trim();
        var weaponNames = ParseWeaponNameAliases(PresetWeaponNameTextBox.Text);
        if (!ValidatePresetDetails(name, weaponNames, null))
        {
            return;
        }

        StepsGrid.CommitEdit(DataGridEditingUnit.Cell, true);
        StepsGrid.CommitEdit(DataGridEditingUnit.Row, true);
        var preset = new RightStickSequencePresetSettings
        {
            Name = name,
            Steps = CopySteps(Steps)
        };
        SetPresetWeaponNames(preset, weaponNames);
        CapturePresetConfiguration(preset);
        _presets.Add(preset);
        PresetSelector.SelectedValue = preset.Id;
        SequenceStatusText.Text = $"「{preset.Name}」を新しいプリセットとして保存しました。";
        RaiseSettingsChanged();
    }

    private void OnCreateSequenceClick(object sender, RoutedEventArgs e)
    {
        CommitCurrentPreset();
        var currentPreset = _presets.FirstOrDefault(
            preset => string.Equals(preset.Id, _activePresetId, StringComparison.OrdinalIgnoreCase));
        var index = 1;
        var name = $"シーケンス {index}";
        while (_presets.Any(preset => string.Equals(preset.Name, name, StringComparison.OrdinalIgnoreCase)))
        {
            index++;
            name = $"シーケンス {index}";
        }

        var preset = new RightStickSequencePresetSettings
        {
            Name = name,
            WeaponName = string.Empty,
            Steps = new List<RightStickSequenceStepSettings>(),
            ConfigurationVersion = 1,
            RandomizeSteps = currentPreset?.RandomizeSteps ?? false,
            ColorReductionEnabled = currentPreset?.ColorReductionEnabled ?? true,
            ColorMonitoringMode = currentPreset?.ColorMonitoringMode ?? "PlaybackOnly",
            ScopeReductionEnabled = currentPreset?.ScopeReductionEnabled ?? false,
            RequiresScopeMatch = currentPreset?.RequiresScopeMatch ?? false,
            ScopeMonitoringMode = currentPreset?.ScopeMonitoringMode ?? "WeaponRecognized",
            ScopeRegionSet = currentPreset?.ScopeRegionSet ?? false,
            ScopeRegionXPercent = currentPreset?.ScopeRegionXPercent ?? 50,
            ScopeRegionYPercent = currentPreset?.ScopeRegionYPercent ?? 50,
            ScopeRegionWidthPercent = currentPreset?.ScopeRegionWidthPercent ?? 5,
            ScopeRegionHeightPercent = currentPreset?.ScopeRegionHeightPercent ?? 5,
            ScopeReductionProfiles = (currentPreset?.ScopeReductionProfiles ?? new())
                .Where(profile => profile.ShapeTemplateData is { Length: 1024 })
                .Select(profile => new RightStickScopeReductionProfileSettings
                {
                    Name = profile.Name,
                    ShapeTemplateData = profile.ShapeTemplateData.ToArray()
                })
                .ToList()
        };
        _presets.Add(preset);
        PresetSelector.SelectedValue = preset.Id;
        SequenceStatusText.Text = $"空の「{preset.Name}」を作成しました。ステップを追加して保存できます。";
        RaiseSettingsChanged();
    }

    private bool ValidatePresetDetails(string name, IReadOnlyList<string> weaponNames, string? excludedPresetId)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            SequenceStatusText.Text = "シーケンスプリセット名を入力してください。";
            return false;
        }

        if (_presets.Any(preset =>
                !string.Equals(preset.Id, excludedPresetId, StringComparison.OrdinalIgnoreCase) &&
                string.Equals(preset.Name, name, StringComparison.OrdinalIgnoreCase)))
        {
            SequenceStatusText.Text = "同じ名前のシーケンスプリセットがすでにあります。";
            return false;
        }

        var normalizedNames = weaponNames
            .Select(NormalizeWeaponName)
            .Where(normalized => normalized.Length > 0)
            .ToList();
        if (normalizedNames.Count != normalizedNames.Distinct(StringComparer.Ordinal).Count())
        {
            SequenceStatusText.Text = "同じ武器名が複数回登録されています。";
            return false;
        }

        var registeredNames = _presets
            .Where(preset => !string.Equals(preset.Id, excludedPresetId, StringComparison.OrdinalIgnoreCase))
            .SelectMany(GetPresetWeaponNames)
            .Select(NormalizeWeaponName)
            .ToHashSet(StringComparer.Ordinal);
        if (normalizedNames.Any(registeredNames.Contains))
        {
            SequenceStatusText.Text = "登録名のいずれかが、ほかのシーケンスにすでに登録されています。";
            return false;
        }

        return true;
    }

    private void OnDeletePresetClick(object sender, RoutedEventArgs e)
    {
        if (_presets.Count <= 1)
        {
            SequenceStatusText.Text = "最後のプリセットは削除できません。";
            return;
        }

        var preset = _presets.FirstOrDefault(
            item => string.Equals(item.Id, _activePresetId, StringComparison.OrdinalIgnoreCase));
        if (preset is null)
        {
            return;
        }

        var result = MessageBox.Show(
            Window.GetWindow(this),
            $"「{preset.Name}」を削除しますか？\nこの操作は取り消せません。",
            "シーケンスの削除確認",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning,
            MessageBoxResult.No);
        if (result != MessageBoxResult.Yes)
        {
            return;
        }

        StopPlaybackAndResetTriggers("シーケンスプリセットを削除しました。");
        _presets.Remove(preset);
        _activePresetId = string.Empty;
        PresetSelector.SelectedValue = _presets[0].Id;
        RaiseSettingsChanged();
    }

    private void OnAutoWeaponSwitchChanged(object sender, RoutedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        _ocrGeneration++;
        _lastWeaponObservation = string.Empty;
        _sameWeaponObservationCount = 0;
        _weaponOcrUnavailable = false;
        SetWeaponOcrReady(false);
        StopPlaybackAndResetTriggers("武器の再認識までシーケンスを停止します。");
        UpdateUnmatchedPresetRightStickControl();
        UpdateWeaponOcrTimer();
        WeaponOcrStatusText.Text = AutoWeaponSwitchCheckBox.IsChecked == true
            ? "武器名OCRを開始します。画面右下の認識範囲を確認してください。"
            : "OCR自動切替はオフです。";
        RaiseSettingsChanged();
    }

    private void OnOcrRegionChanged(object sender, RoutedEventArgs e)
    {
        if (_loadingSettings || !TryReadPercent(OcrRegionXTextBox, out var x) ||
            !TryReadPercent(OcrRegionYTextBox, out var y) ||
            !TryReadPercent(OcrRegionWidthTextBox, out var width) ||
            !TryReadPercent(OcrRegionHeightTextBox, out var height) ||
            width <= 0 || height <= 0 || x + width > 100 || y + height > 100)
        {
            if (!_loadingSettings)
            {
                SetOcrRegionText();
                WeaponOcrStatusText.Text = "認識範囲は0～100%で、X+幅とY+高さが100%以内になるよう設定してください。";
            }

            return;
        }

        _ocrRegionXPercent = x;
        _ocrRegionYPercent = y;
        _ocrRegionWidthPercent = width;
        _ocrRegionHeightPercent = height;
        _ocrGeneration++;
        _lastWeaponObservation = string.Empty;
        _sameWeaponObservationCount = 0;
        _weaponOcrUnavailable = false;
        SetWeaponOcrReady(false);
        StopPlaybackAndResetTriggers("OCR範囲を変更したため、武器の再認識まで再生を停止します。");
        UpdateWeaponOcrTimer();
        WeaponOcrStatusText.Text = "武器名OCRの認識範囲を更新しました。";
        RaiseSettingsChanged();
    }

    private async void OnChooseOcrRegionClick(object sender, RoutedEventArgs e)
    {
        if (_waitingForOcrRegionHotKey)
        {
            CancelOcrRegionHotKey();
            WeaponOcrStatusText.Text = "認識範囲の選択をキャンセルしました。";
            return;
        }

        _weaponOcrTimer.Stop();
        _ocrGeneration++;
        if (!TryRegisterF8HotKey(OcrRegionHotKeyId))
        {
            WeaponOcrStatusText.Text =
                $"範囲選択キーF8を登録できませんでした（Windowsエラー {Marshal.GetLastWin32Error()}）。別のアプリのショートカットと競合していないか確認してください。";
            UpdateWeaponOcrTimer();
            return;
        }

        _waitingForOcrRegionHotKey = true;
        UiCaptureSuspensionChanged?.Invoke(true);
        ChooseOcrRegionButton.Content = "F8待機中（取消）";
        WeaponOcrStatusText.Text = "ゲーム画面に切り替えてF8を押すと、その画面を撮影して範囲選択を開始します。もう一度ボタンを押すとキャンセルします。";
    }

    private void OnPickRuleMonitorLocationClick(object sender, RoutedEventArgs e)
    {
        BeginColorPick(pickColor: false);
    }

    private void OnAddMonitorLocationColorClick(object sender, RoutedEventArgs e)
    {
        if (!_colorSampleLocationSet)
        {
            ColorRecognitionStatusText.Text = "先に共通の「監視位置を指定」で位置を設定してください。";
            return;
        }

        try
        {
            var sampledColor = WeaponNameOcrService.ReadPrimaryScreenPixel(_colorSampleXPercent, _colorSampleYPercent);
            var colorHex = $"#{sampledColor.R:X2}{sampledColor.G:X2}{sampledColor.B:X2}";
            var wasAdded = AddSharedColor(colorHex);
            var reductionAdded = AddSequenceColorReductionRule(colorHex);

            ColorReductionRulesList.Items.Refresh();
            ColorRecognitionSwatch.Background = CreateMediaBrush(sampledColor);
            ColorRecognitionSampleText.Text = $"現在色: {colorHex}";
            ResetColorMatches();
            ColorRecognitionStatusText.Text =
                $"{(wasAdded ? $"色 {colorHex} を全シーケンス共通の対象色に追加しました。" : $"色 {colorHex} は共通対象色に登録済みです。")}" +
                (reductionAdded ? "現在のシーケンスに減少率設定を追加しました。" : "現在のシーケンスの減少率設定は登録済みです。");
            if (IsColorMonitoringActive)
            {
                OnColorSampleTimerTick(this, EventArgs.Empty);
            }
            RaiseSettingsChanged();
        }
        catch (Exception ex)
        {
            ColorRecognitionStatusText.Text = $"監視位置の色を追加できませんでした: {ex.Message}";
        }
    }

    private void OnPickSharedColorClick(object sender, RoutedEventArgs e)
    {
        BeginColorPick(pickColor: true, addToSharedPalette: true);
    }

    private void OnRemoveSharedColorClick(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { DataContext: string colorHex })
        {
            return;
        }

        var color = ColorTranslator.FromHtml(colorHex).ToArgb();
        var existingColor = SharedColorMonitorColors.FirstOrDefault(item =>
            TryGetColorArgb(item, out var argb) && argb == color);
        if (existingColor is null || !SharedColorMonitorColors.Remove(existingColor))
        {
            return;
        }

        ResetColorMatches();
        if (IsColorMonitoringActive)
        {
            OnColorSampleTimerTick(this, EventArgs.Empty);
        }
        RaiseSettingsChanged();
    }

    private void OnAddSequenceColorRuleClick(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { DataContext: string colorHex })
        {
            return;
        }

        if (AddSequenceColorReductionRule(colorHex))
        {
            ColorRecognitionStatusText.Text =
                $"色 {colorHex} の減少率設定を現在のシーケンスに追加しました。他のシーケンスの減少率には影響しません。";
            RaiseSettingsChanged();
        }
        else
        {
            ColorRecognitionStatusText.Text = $"色 {colorHex} の減少率設定は現在のシーケンスに登録済みです。";
        }
    }

    private bool AddSequenceColorReductionRule(string colorHex)
    {
        if (!TryGetColorArgb(colorHex, out var colorArgb) ||
            ColorReductionRules.Any(rule =>
                TryGetColorArgb(rule.ColorHex, out var existingArgb) && existingArgb == colorArgb))
        {
            return false;
        }

        ColorReductionRules.Add(new RightStickColorReductionRuleSettings { ColorHex = colorHex });
        ColorReductionRulesList.Items.Refresh();
        return true;
    }

    private bool AddSharedColor(string colorHex)
    {
        if (!TryNormalizeColorHex(colorHex, out var normalizedColorHex))
        {
            throw new ArgumentException($"色コード「{colorHex}」が有効ではありません。", nameof(colorHex));
        }

        var colorArgb = ColorTranslator.FromHtml(normalizedColorHex).ToArgb();
        if (SharedColorMonitorColors.Any(item =>
                TryGetColorArgb(item, out var existingArgb) && existingArgb == colorArgb))
        {
            return false;
        }

        SharedColorMonitorColors.Add(normalizedColorHex);
        return true;
    }

    private void ResetColorMatches()
    {
        _matchedColorArgbValues.Clear();
        _pendingColorArgbValues.Clear();
        _consecutiveColorMatchObservations = 0;
        RefreshActiveColorReduction();
    }

    private void BeginColorPick(
        bool pickColor,
        bool addToSharedPalette = false)
    {
        if (_waitingForColorPickHotKey)
        {
            var wasAddingSharedColor = _addingSharedColor;
            CancelColorPickHotKey();
            ColorRecognitionStatusText.Text = wasAddingSharedColor
                ? "共通対象色の選択をキャンセルしました。"
                : "監視位置の選択をキャンセルしました。";
            return;
        }

        if (!TryRegisterF8HotKey(ColorPickHotKeyId))
        {
            ColorRecognitionStatusText.Text =
                $"F8を登録できません（Windowsエラー {Marshal.GetLastWin32Error()}）。";
            return;
        }

        _addingSharedColor = pickColor && addToSharedPalette;
        _selectingColorMonitorLocation = !pickColor;
        _waitingForColorPickHotKey = true;
        UiCaptureSuspensionChanged?.Invoke(true);
        ColorRecognitionStatusText.Text = _addingSharedColor
            ? "F8待機中：ゲーム画面に切り替えてF8を押し、表示された画面で共通対象色をクリックしてください。もう一度ボタンを押すと取消。"
            : !pickColor
                ? "F8待機中：ゲーム画面に切り替えてF8を押し、表示された画面で監視位置をクリックしてください。もう一度ボタンを押すと取消。"
                : "F8待機中：ゲーム画面に切り替えてF8を押し、表示された画面で対象色をクリックしてください。もう一度ボタンを押すと取消。";
    }

    private bool TryRegisterF8HotKey(int id)
    {
        var window = Window.GetWindow(this);
        if (window is null)
        {
            return false;
        }

        var handle = new WindowInteropHelper(window).Handle;
        var source = HwndSource.FromHwnd(handle);
        if (source is null)
        {
            return false;
        }

        if (!ReferenceEquals(_hotKeySource, source))
        {
            RemoveHotKeyWindowHook();
            _hotKeySource = source;
            _hotKeyWindowHandle = handle;
            source.AddHook(OnHotKeyWindowMessage);
        }

        return RegisterHotKey(_hotKeyWindowHandle, id, ModNoRepeat, VirtualKeyF8);
    }

    private IntPtr OnHotKeyWindowMessage(
        IntPtr hwnd,
        int message,
        IntPtr wParam,
        IntPtr lParam,
        ref bool handled)
    {
        if (message != HotKeyMessage)
        {
            return IntPtr.Zero;
        }

        var hotKeyId = wParam.ToInt32();
        if (hotKeyId == OcrRegionHotKeyId && _waitingForOcrRegionHotKey)
        {
            handled = true;
            CancelOcrRegionHotKey(keepCaptureSuspended: true);
            _ = CaptureOcrRegionFromCurrentScreenAsync();
        }
        else if (hotKeyId == ColorPickHotKeyId && _waitingForColorPickHotKey)
        {
            handled = true;
            CancelColorPickHotKey(keepCaptureSuspended: true);
            _ = PickColorFromCurrentScreenAsync();
        }
        else if (hotKeyId == ScopeRegionHotKeyId && _waitingForScopeRegionHotKey)
        {
            handled = true;
            CancelScopeRegionHotKey(keepCaptureSuspended: true);
            _ = CaptureScopeRegionFromCurrentScreenAsync();
        }

        return IntPtr.Zero;
    }

    private void RemoveHotKeyWindowHook()
    {
        _hotKeySource?.RemoveHook(OnHotKeyWindowMessage);
        _hotKeySource = null;
        _hotKeyWindowHandle = IntPtr.Zero;
    }

    private async Task PickColorFromCurrentScreenAsync()
    {
        try
        {
            var screenshot = await Task.Run(WeaponNameOcrService.CapturePrimaryScreenPng);
            var picker = new ScreenColorPickerWindow(
                screenshot,
                pickColor: _addingSharedColor)
            {
                Topmost = true
            };
            if (picker.ShowDialog() != true)
            {
                ColorRecognitionStatusText.Text = "色または監視位置の選択をキャンセルしました。";
                return;
            }

            if (_selectingColorMonitorLocation)
            {
                _colorSampleXPercent = picker.XPercent;
                _colorSampleYPercent = picker.YPercent;
                _colorSampleLocationSet = true;
                UpdateColorMonitorLocationText();
                ColorRecognitionStatusText.Text =
                    $"共通の監視位置を X:{_colorSampleXPercent:0.##}% Y:{_colorSampleYPercent:0.##}% に設定しました。";
                UpdateColorMonitoring();
            }
            else if (_addingSharedColor)
            {
                if (picker.SelectedColor is not Color pickedColor)
                {
                    throw new InvalidOperationException("スポイトした色を取得できませんでした。");
                }

                var hex = $"#{pickedColor.R:X2}{pickedColor.G:X2}{pickedColor.B:X2}";
                var wasAdded = AddSharedColor(hex);
                var reductionAdded = AddSequenceColorReductionRule(hex);
                ColorReductionRulesList.Items.Refresh();
                ResetColorMatches();
                ColorRecognitionStatusText.Text =
                    $"{(wasAdded ? $"色 {hex} を全シーケンス共通の対象色に追加しました。" : $"色 {hex} はすでに全シーケンス共通の対象色に登録されています。")}" +
                    (reductionAdded ? "現在のシーケンスに減少率設定を追加しました。" : "現在のシーケンスの減少率設定は登録済みです。");
                if (IsColorMonitoringActive)
                {
                    OnColorSampleTimerTick(this, EventArgs.Empty);
                }
            }

            RaiseSettingsChanged();
        }
        catch (Exception ex)
        {
            ColorRecognitionStatusText.Text = $"画面から色または監視位置を取得できませんでした: {ex.Message}";
        }
        finally
        {
            _addingSharedColor = false;
            _selectingColorMonitorLocation = false;
            UiCaptureSuspensionChanged?.Invoke(false);
        }
    }

    private void CancelColorPickHotKey(bool keepCaptureSuspended = false)
    {
        if (!_waitingForColorPickHotKey)
        {
            return;
        }

        _waitingForColorPickHotKey = false;
        if (!keepCaptureSuspended)
        {
            _addingSharedColor = false;
            _selectingColorMonitorLocation = false;
        }
        if (!UnregisterHotKey(_hotKeyWindowHandle, ColorPickHotKeyId))
        {
            ColorRecognitionStatusText.Text =
                $"F8の登録解除に失敗しました（Windowsエラー {Marshal.GetLastWin32Error()}）。";
        }

        if (!keepCaptureSuspended)
        {
            UiCaptureSuspensionChanged?.Invoke(false);
        }
    }

    private void OnRemoveColorRuleClick(object sender, RoutedEventArgs e)
    {
        if (sender is Button { DataContext: RightStickColorReductionRuleSettings rule })
        {
            ColorReductionRules.Remove(rule);
            RefreshActiveColorReduction();
            RaiseSettingsChanged();
        }
    }

    private void OnSelectedColorStepReductionChanged(object sender, TextChangedEventArgs e)
    {
        if (sender is not TextBox { IsKeyboardFocused: true } textBox ||
            textBox.DataContext is not RightStickColorReductionRuleSettings rule)
        {
            return;
        }

        if (!float.TryParse(
                textBox.Text,
                System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.CurrentCulture,
                out var value) ||
            !float.IsFinite(value) ||
            value is < 0 or > 100)
        {
            ColorRecognitionStatusText.Text = "各ステップの横・縦出力減少率は0～100%で指定してください。";
            return;
        }

        if (ReferenceEquals(textBox.DataContext, rule))
        {
            if (textBox.GetBindingExpression(TextBox.TextProperty)?.ResolvedSourcePropertyName ==
                nameof(rule.SelectedStepHorizontalReductionPercent))
            {
                rule.SelectedStepHorizontalReductionPercent = value;
            }
            else
            {
                rule.SelectedStepReductionPercent = value;
            }
        }

        ApplySelectedColorStepReduction(rule);
    }

    private void ApplySelectedColorStepReduction(RightStickColorReductionRuleSettings rule)
    {
        if (!SequenceStepNumbers.Contains(rule.SelectedStepNumber) ||
            !float.IsFinite(rule.SelectedStepHorizontalReductionPercent) ||
            rule.SelectedStepHorizontalReductionPercent is < 0 or > 100 ||
            !float.IsFinite(rule.SelectedStepReductionPercent) ||
            rule.SelectedStepReductionPercent is < 0 or > 100)
        {
            ColorRecognitionStatusText.Text = "横・縦出力の減少率は、選択したステップに対して0～100%で指定してください。";
            return;
        }

        var existingReduction = rule.StepReductions.FirstOrDefault(
            item => item.StepNumber == rule.SelectedStepNumber);
        if (existingReduction is null)
        {
            rule.StepReductions.Add(new RightStickColorStepReductionSettings
            {
                StepNumber = rule.SelectedStepNumber,
                HorizontalReductionPercent = rule.SelectedStepHorizontalReductionPercent,
                VerticalReductionPercent = rule.SelectedStepReductionPercent
            });
        }
        else
        {
            existingReduction.HorizontalReductionPercent = rule.SelectedStepHorizontalReductionPercent;
            existingReduction.VerticalReductionPercent = rule.SelectedStepReductionPercent;
        }

        rule.VerticalReductionPercent = 0;
        ColorReductionRulesList.Items.Refresh();
        RefreshActiveColorReduction();
        RaiseSettingsChanged();
        ColorRecognitionStatusText.Text =
            $"ステップ {rule.SelectedStepNumber} の横 {rule.SelectedStepHorizontalReductionPercent:0.##}%・縦 {rule.SelectedStepReductionPercent:0.##}% を即時適用しました。";
    }

    private void OnColorStepReductionChanged(object sender, RoutedEventArgs e)
    {
        if (sender is TextBox { IsKeyboardFocused: true, DataContext: RightStickColorStepReductionSettings reduction } &&
            (!float.IsFinite(reduction.HorizontalReductionPercent) ||
             reduction.HorizontalReductionPercent is < 0 or > 100 ||
             !float.IsFinite(reduction.VerticalReductionPercent) ||
             reduction.VerticalReductionPercent is < 0 or > 100))
        {
            ColorRecognitionStatusText.Text = "各ステップの横・縦出力減少率は0～100%で指定してください。";
            return;
        }

        RefreshActiveColorReduction();
        _ = Dispatcher.BeginInvoke(RaiseSettingsChanged, DispatcherPriority.Background);
    }

    private void OnRemoveColorStepReductionClick(object sender, RoutedEventArgs e)
    {
        if (sender is Button { DataContext: RightStickColorStepReductionSettings reduction })
        {
            var rule = ColorReductionRules.FirstOrDefault(item => item.StepReductions.Contains(reduction));
            if (rule is not null)
            {
                rule.StepReductions.Remove(reduction);
                ColorReductionRulesList.Items.Refresh();
                RefreshActiveColorReduction();
                RaiseSettingsChanged();
            }
        }
    }

    private void OnScopeReductionEnabledClick(object sender, RoutedEventArgs e)
    {
        _scopeRecognitionGeneration++;
        _matchedScopeProfile = null;
        _scopeMismatchConfirmed = false;
        _lastScopeRecognitionTimestamp = 0;
        UpdateColorMonitoring();
        OnScopeSampleTimerTick(this, EventArgs.Empty);
        RaiseSettingsChanged();
    }

    private void OnSequenceRequiresScopeMatchClick(object sender, RoutedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        _matchedScopeProfile = null;
        _scopeMismatchConfirmed = false;
        _scopeConfidence = 0;
        _scopeAmbiguous = false;
        _scopeReadError = string.Empty;
        _scopeRecognitionGeneration++;
        _lastScopeRecognitionTimestamp = 0;
        if (IsScopeMatchRequired && _playbackActive)
        {
            StopPlaybackAndResetTriggers("スコープ形状の一致を確認するため、シーケンスを停止しました。");
        }

        UpdateColorMonitoring();
        OnScopeSampleTimerTick(this, EventArgs.Empty);
        RaiseSettingsChanged();
    }

    private void OnScopeMonitoringModeChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        _scopeRecognitionGeneration++;
        _matchedScopeProfile = null;
        _scopeMismatchConfirmed = false;
        _scopeConfidence = 0;
        _scopeAmbiguous = false;
        _scopeReadError = string.Empty;
        _lastScopeRecognitionTimestamp = 0;
        if (IsScopeMatchRequired && _playbackActive)
        {
            StopPlaybackAndResetTriggers("スコープ認識モードが変わったため、再判定までシーケンスを停止しました。");
        }

        UpdateColorMonitoring();
        RaiseSettingsChanged();
    }

    private void OnScopeRecognitionIntervalChanged(object sender, RoutedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        if (!int.TryParse(
                ScopeRecognitionIntervalTextBox.Text,
                System.Globalization.NumberStyles.Integer,
                System.Globalization.CultureInfo.InvariantCulture,
                out var intervalSeconds) ||
            intervalSeconds is < MinimumScopeRecognitionIntervalSeconds or > MaximumScopeRecognitionIntervalSeconds)
        {
            ScopeRecognitionIntervalTextBox.Text = _scopeRecognitionIntervalSeconds.ToString(
                System.Globalization.CultureInfo.InvariantCulture);
            ScopeRecognitionStatusText.Text =
                $"判定間隔は{MinimumScopeRecognitionIntervalSeconds}～{MaximumScopeRecognitionIntervalSeconds}秒で入力してください。";
            return;
        }

        _scopeRecognitionIntervalSeconds = intervalSeconds;
        _lastScopeRecognitionTimestamp = 0;
        OnScopeSampleTimerTick(this, EventArgs.Empty);
        RaiseSettingsChanged();
    }

    private void OnAddScopeProfileClick(object sender, RoutedEventArgs e)
    {
        if (ScopeReductionProfiles.Count >= MaximumScopeProfiles)
        {
            ScopeRecognitionStatusText.Text = $"倍率形状は最大{MaximumScopeProfiles}件まで登録できます。";
            return;
        }

        var profile = new RightStickScopeReductionProfileSettings
        {
            Name = $"倍率 {ScopeReductionProfiles.Count + 1}",
            SelectedStepNumber = SequenceStepNumbers.FirstOrDefault(1)
        };
        ScopeReductionProfiles.Add(profile);
        _scopeRecognitionGeneration++;
        ScopeRecognitionStatusText.Text =
            $"「{profile.Name}」を追加しました。スコープ範囲を選択してから「現在の形を登録」を押してください。";
        _ = Dispatcher.BeginInvoke(
            () => ScopeProfilesScrollViewer.ScrollToEnd(),
            DispatcherPriority.Loaded);
        RaiseSettingsChanged();
    }

    private void OnRemoveScopeProfileClick(object sender, RoutedEventArgs e)
    {
        if (sender is Button { DataContext: RightStickScopeReductionProfileSettings profile })
        {
            ScopeReductionProfiles.Remove(profile);
            _scopeRecognitionGeneration++;
            if (ReferenceEquals(_matchedScopeProfile, profile))
            {
                _matchedScopeProfile = null;
                _scopeMismatchConfirmed = false;
                RefreshActiveColorReduction();
            }

            UpdateColorMonitoring();
            RaiseSettingsChanged();
        }
    }

    private async void OnCaptureScopeShapeClick(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { DataContext: RightStickScopeReductionProfileSettings profile })
        {
            return;
        }

        if (!_scopeRegionSet)
        {
            ScopeRecognitionStatusText.Text = "先にスコープ表示範囲を選択してください。";
            return;
        }

        try
        {
            var region = WeaponNameOcrService.GetPrimaryScreenRegion(
                _scopeRegionXPercent,
                _scopeRegionYPercent,
                _scopeRegionWidthPercent,
                _scopeRegionHeightPercent);
            var window = Window.GetWindow(this);
            var previousWindowState = window?.WindowState;
            _scopeRecognitionGeneration++;
            if (window is not null)
            {
                window.WindowState = WindowState.Minimized;
            }

            ScopeRecognitionStatusText.Text = "スコープ形状を取得しています。";
            UiCaptureSuspensionChanged?.Invoke(true);
            try
            {
                await Task.Delay(250);
                profile.ShapeTemplateData = await Task.Run(() => ScopeShapeMatcher.CaptureTemplate(region));
                _scopeRecognitionGeneration++;
                _matchedScopeProfile = null;
                _scopeMismatchConfirmed = false;
                _scopeConfidence = 0;
                _scopeAmbiguous = false;
                _scopeReadError = string.Empty;
                _lastScopeRecognitionTimestamp = 0;
            }
            finally
            {
                if (window is not null && previousWindowState.HasValue)
                {
                    window.WindowState = previousWindowState.Value;
                }

                UiCaptureSuspensionChanged?.Invoke(false);
            }

            ScopeRecognitionStatusText.Text = $"「{profile.Name}」のスコープ形状を登録しました。";
            UpdateColorMonitoring();
            RaiseSettingsChanged();
        }
        catch (Exception ex)
        {
            ScopeRecognitionStatusText.Text = $"スコープ形状を登録できませんでした: {ex.Message}";
        }
    }

    private void OnScopeProfileChanged(object sender, RoutedEventArgs e)
    {
        _ = Dispatcher.BeginInvoke(RaiseSettingsChanged, DispatcherPriority.Background);
    }

    private void OnScopeStepSelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (sender is not ComboBox { DataContext: RightStickScopeReductionProfileSettings profile })
        {
            return;
        }

        var reduction = profile.StepReductions.FirstOrDefault(
            item => item.StepNumber == profile.SelectedStepNumber);
        profile.SelectedStepHorizontalReductionPercent = reduction?.HorizontalReductionPercent ?? 0;
        profile.SelectedStepVerticalReductionPercent = reduction?.VerticalReductionPercent ?? 0;
    }

    private void OnSetScopeStepReductionClick(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { DataContext: RightStickScopeReductionProfileSettings profile })
        {
            return;
        }

        if (!SequenceStepNumbers.Contains(profile.SelectedStepNumber) ||
            !float.IsFinite(profile.SelectedStepHorizontalReductionPercent) ||
            profile.SelectedStepHorizontalReductionPercent is < 0 or > 100 ||
            !float.IsFinite(profile.SelectedStepVerticalReductionPercent) ||
            profile.SelectedStepVerticalReductionPercent is < 0 or > 100)
        {
            ScopeRecognitionStatusText.Text = "横・縦出力の減少率は、選択したステップに対して0～100%で指定してください。";
            return;
        }

        var reduction = profile.StepReductions.FirstOrDefault(
            item => item.StepNumber == profile.SelectedStepNumber);
        if (reduction is null)
        {
            profile.StepReductions.Add(new RightStickScopeStepReductionSettings
            {
                StepNumber = profile.SelectedStepNumber,
                HorizontalReductionPercent = profile.SelectedStepHorizontalReductionPercent,
                VerticalReductionPercent = profile.SelectedStepVerticalReductionPercent
            });
        }
        else
        {
            reduction.HorizontalReductionPercent = profile.SelectedStepHorizontalReductionPercent;
            reduction.VerticalReductionPercent = profile.SelectedStepVerticalReductionPercent;
        }

        RefreshActiveColorReduction();
        RaiseSettingsChanged();
        ScopeRecognitionStatusText.Text =
            $"「{profile.Name}」のステップ {profile.SelectedStepNumber} に横 {profile.SelectedStepHorizontalReductionPercent:0.##}%・縦 {profile.SelectedStepVerticalReductionPercent:0.##}% を設定しました。";
    }

    private void OnScopeStepReductionChanged(object sender, RoutedEventArgs e)
    {
        if (sender is TextBox { DataContext: RightStickScopeStepReductionSettings reduction } &&
            (!float.IsFinite(reduction.HorizontalReductionPercent) ||
             reduction.HorizontalReductionPercent is < 0 or > 100 ||
             !float.IsFinite(reduction.VerticalReductionPercent) ||
             reduction.VerticalReductionPercent is < 0 or > 100))
        {
            ScopeRecognitionStatusText.Text = "各ステップの横・縦出力減少率は0～100%で指定してください。";
            return;
        }

        RefreshActiveColorReduction();
        _ = Dispatcher.BeginInvoke(RaiseSettingsChanged, DispatcherPriority.Background);
    }

    private void OnRemoveScopeStepReductionClick(object sender, RoutedEventArgs e)
    {
        if (sender is Button { DataContext: RightStickScopeStepReductionSettings reduction })
        {
            var profile = ScopeReductionProfiles.FirstOrDefault(
                item => item.StepReductions.Contains(reduction));
            if (profile is not null)
            {
                profile.StepReductions.Remove(reduction);
                RefreshActiveColorReduction();
                RaiseSettingsChanged();
            }
        }
    }

    private void OnColorReductionEnabledClick(object sender, RoutedEventArgs e)
    {
        UpdateColorMonitoring();
        if (IsColorMonitoringActive)
        {
            OnColorSampleTimerTick(this, EventArgs.Empty);
        }
        else
        {
            ColorRecognitionStatusText.Text = IsColorReductionEnabled
                ? GetColorMonitoringWaitingStatus()
                : "色によるスティック出力の減少は無効です。";
        }
        RaiseSettingsChanged();
    }

    private void OnColorSampleTimerTick(object? sender, EventArgs e)
    {
        OnScopeSampleTimerTick(this, EventArgs.Empty);
        if (!IsColorMonitoringActive || !_colorSampleLocationSet || SharedColorMonitorColors.Count == 0)
        {
            _matchedColorArgbValues.Clear();
            _pendingColorArgbValues.Clear();
            _consecutiveColorMatchObservations = 0;
            _consecutiveColorReadFailures = 0;
            _colorReadFailed = false;
            RefreshActiveColorReduction();
            ColorRecognitionStatusText.Text = !IsColorReductionEnabled
                ? "色によるスティック出力の減少は無効です。"
                : !IsColorMonitoringActive
                    ? GetColorMonitoringWaitingStatus()
                    : SharedColorMonitorColors.Count == 0
                        ? "設定不足：共通対象色を先に登録してください。"
                        : "設定不足：共通の「監視位置を指定」で監視位置を選んでください。";
            return;
        }

        try
        {
            foreach (var rule in ColorReductionRules)
            {
                if (!TryReadColorRule(rule, out var error))
                {
                    HandleColorReadFailure($"設定エラー：{error}");
                    return;
                }
            }

            var sampledColor = WeaponNameOcrService.ReadPrimaryScreenPixel(_colorSampleXPercent, _colorSampleYPercent);
            var matchingColors = new List<(int Argb, Color Target, int Distance)>();
            foreach (var colorHex in SharedColorMonitorColors)
            {
                var targetColor = ColorTranslator.FromHtml(colorHex);
                var channelTolerance = ColorMatchChannelTolerance;
                if (Math.Abs(sampledColor.R - targetColor.R) <= channelTolerance &&
                    Math.Abs(sampledColor.G - targetColor.G) <= channelTolerance &&
                    Math.Abs(sampledColor.B - targetColor.B) <= channelTolerance)
                {
                    matchingColors.Add((targetColor.ToArgb(), targetColor, GetColorDistanceSquared(sampledColor, targetColor)));
                }
            }

            var matches = new HashSet<int>();
            if (matchingColors.Count > 0)
            {
                var closestDistance = matchingColors.Min(match => match.Distance);
                var closestColors = matchingColors
                    .Where(match => match.Distance == closestDistance)
                    .ToList();
                if (closestColors.Select(match => match.Argb).Distinct().Count() == 1)
                {
                    matches.Add(closestColors[0].Argb);
                }
            }

            if (_matchedColorArgbValues.SetEquals(matches))
            {
                _pendingColorArgbValues.Clear();
                _consecutiveColorMatchObservations = 0;
            }
            else if (matches.Count > 0)
            {
                _matchedColorArgbValues.Clear();
                _matchedColorArgbValues.UnionWith(matches);
                _pendingColorArgbValues.Clear();
                _consecutiveColorMatchObservations = 0;
                RefreshActiveColorReduction();
            }
            else
            {
                if (!_pendingColorArgbValues.SetEquals(matches))
                {
                    _pendingColorArgbValues = matches;
                    _consecutiveColorMatchObservations = 1;
                }
                else
                {
                    _consecutiveColorMatchObservations++;
                }

                if (_consecutiveColorMatchObservations >= RequiredStableColorObservations)
                {
                    _matchedColorArgbValues.Clear();
                    _matchedColorArgbValues.UnionWith(_pendingColorArgbValues);
                    _pendingColorArgbValues.Clear();
                    _consecutiveColorMatchObservations = 0;
                    RefreshActiveColorReduction();
                }
            }

            _consecutiveColorReadFailures = 0;
            _colorReadFailed = false;

            ColorRecognitionSwatch.Background = CreateMediaBrush(sampledColor);
            ColorRecognitionSampleText.Text = $"現在色: #{sampledColor.R:X2}{sampledColor.G:X2}{sampledColor.B:X2}";
            var displayedStepNumber = _playbackActive ? _currentStep + 1 : 1;
            var (currentHorizontalReduction, currentVerticalReduction) =
                GetCombinedReductionsForStep(displayedStepNumber);
            var sequenceVerticalOutput = _playbackActive && _currentStep < _activeSteps.Length
                ? _activeSteps[_currentStep].Y *
                  Math.Max(0, _activeSteps[_currentStep].VerticalStrength * 100 - currentVerticalReduction)
                : 0;
            var sequenceVerticalInput = _playbackActive && _currentStep < _activeSteps.Length
                ? _activeSteps[_currentStep].Y * _activeSteps[_currentStep].VerticalStrength * 100
                : 0;
            var matchedColors = _matchedColorArgbValues.Count == 0
                ? "登録色に近くないため無視"
                : $"一致した色: {string.Join(" + ", SharedColorMonitorColors.Where(colorHex =>
                    TryGetColorArgb(colorHex, out var argb) && _matchedColorArgbValues.Contains(argb))
                    .Select(colorHex => GetColorMatchStatus(colorHex, displayedStepNumber)))}";
            var reductionStatus =
                $"ステップ {displayedStepNumber} の合算減少率: 横 {currentHorizontalReduction:0.##}%・縦 {currentVerticalReduction:0.##}%。";
            var outputStatus = _playbackActive
                ? $"シーケンス縦出力: {sequenceVerticalInput:0.##}% → {sequenceVerticalOutput:0.##}%。"
                : string.Empty;
            var playbackStatus = _playbackActive
                ? "シーケンスに適用中。"
                : "減少を出力に適用するのはシーケンス再生中のみです。";
            ColorRecognitionStatusText.Text =
                $"監視中（共通位置 X:{_colorSampleXPercent:0.##}% Y:{_colorSampleYPercent:0.##}%）：{matchedColors}。{reductionStatus}{outputStatus}{playbackStatus}";
        }
        catch (Exception ex)
        {
            HandleColorReadFailure($"色を読み取れません: {ex.Message}");
        }
    }

    private void HandleColorReadFailure(string status)
    {
        _consecutiveColorReadFailures++;
        if (_consecutiveColorReadFailures <= MaximumTransientColorReadFailures)
        {
            ColorRecognitionStatusText.Text =
                $"色を一時的に読み取れません（{_consecutiveColorReadFailures}/{MaximumTransientColorReadFailures}）。再取得を試みています。";
            return;
        }

        _matchedColorArgbValues.Clear();
        _pendingColorArgbValues.Clear();
        _consecutiveColorMatchObservations = 0;
        _colorReadFailed = true;
        RefreshActiveColorReduction();
        ColorRecognitionStatusText.Text =
            $"{status} 連続して読み取れなかったため、安全のため出力を0にしています。";
    }

    private (float Horizontal, float Vertical) GetCurrentColorReductions()
    {
        if (!IsColorReductionEnabled || !_playbackActive || _colorReadFailed ||
            _matchedColorArgbValues.Count == 0 || _currentStep >= _activeSteps.Length)
        {
            return (0, _colorReadFailed && _playbackActive && IsColorReductionEnabled ? 100 : 0);
        }

        return GetColorReductionsForStep(_currentStep + 1);
    }

    private (float Horizontal, float Vertical) GetCurrentScopeReductions()
    {
        if (!IsScopeReductionEnabled || !_playbackActive || _matchedScopeProfile is null ||
            _currentStep >= _activeSteps.Length)
        {
            return (0, 0);
        }

        return GetScopeReductionsForStep(_currentStep + 1);
    }

    private (float Horizontal, float Vertical) GetCurrentCombinedReductions()
    {
        var color = GetCurrentColorReductions();
        var scope = GetCurrentScopeReductions();
        return (
            Math.Min(100, color.Horizontal + scope.Horizontal),
            Math.Min(100, color.Vertical + scope.Vertical));
    }

    private (float Horizontal, float Vertical) GetColorReductionsForStep(int stepNumber)
    {
        if (!IsColorReductionEnabled || _colorReadFailed || _matchedColorArgbValues.Count == 0)
        {
            return (0, 0);
        }

        var reductions = ColorReductionRules
            .Where(rule => TryGetColorArgb(rule.ColorHex, out var argb) &&
                           _matchedColorArgbValues.Contains(argb))
            .Select(rule => GetColorStepReduction(rule, stepNumber))
            .ToArray();
        return (
            Math.Min(100, reductions.Sum(item => item.Horizontal)),
            Math.Min(100, reductions.Sum(item => item.Vertical)));
    }

    private (float Horizontal, float Vertical) GetScopeReductionsForStep(int stepNumber)
    {
        if (!IsScopeReductionEnabled || _matchedScopeProfile is null)
        {
            return (0, 0);
        }

        var reduction = _matchedScopeProfile.StepReductions?
            .FirstOrDefault(item => item.StepNumber == stepNumber);
        return (
            Math.Clamp(reduction?.HorizontalReductionPercent ?? 0, 0, 100),
            Math.Clamp(reduction?.VerticalReductionPercent ?? 0, 0, 100));
    }

    private (float Horizontal, float Vertical) GetCombinedReductionsForStep(int stepNumber)
    {
        var color = GetColorReductionsForStep(stepNumber);
        var scope = GetScopeReductionsForStep(stepNumber);
        return (
            Math.Min(100, color.Horizontal + scope.Horizontal),
            Math.Min(100, color.Vertical + scope.Vertical));
    }

    private static (float Horizontal, float Vertical) GetColorStepReduction(
        RightStickColorReductionRuleSettings rule,
        int stepNumber)
    {
        var step = rule.StepReductions?.FirstOrDefault(item => item.StepNumber == stepNumber);
        return (step?.HorizontalReductionPercent ?? 0, step?.VerticalReductionPercent ?? 0);
    }

    private void RefreshActiveColorReduction()
    {
        var (horizontalReduction, verticalReduction) = GetCurrentCombinedReductions();
        if (Math.Abs(horizontalReduction - _activeHorizontalReductionPercent) < 0.01f &&
            Math.Abs(verticalReduction - _activeVerticalReductionPercent) < 0.01f)
        {
            return;
        }

        _activeHorizontalReductionPercent = horizontalReduction;
        _activeVerticalReductionPercent = verticalReduction;
        ApplyCurrentStep();
    }

    private static System.Windows.Media.Brush CreateMediaBrush(Color color) =>
        new System.Windows.Media.SolidColorBrush(
            System.Windows.Media.Color.FromRgb(color.R, color.G, color.B));

    private int ColorMatchChannelTolerance =>
        (int)Math.Round((100 - ColorMatchStrictnessSlider.Value) / 100 * MaximumColorMatchChannelTolerance);

    private static int GetColorDistanceSquared(Color first, Color second)
    {
        var red = first.R - second.R;
        var green = first.G - second.G;
        var blue = first.B - second.B;
        return red * red + green * green + blue * blue;
    }

    private string GetColorMatchStatus(string colorHex, int stepNumber)
    {
        if (!TryGetColorArgb(colorHex, out var targetArgb))
        {
            return colorHex;
        }

        var reductions = ColorReductionRules
            .Where(rule => TryGetColorArgb(rule.ColorHex, out var argb) && argb == targetArgb)
            .Select(rule => GetColorStepReduction(rule, stepNumber))
            .ToArray();
        if (reductions.Length == 0)
        {
            return $"{colorHex}（このシーケンスの減少率未設定）";
        }

        return $"{colorHex}（横{Math.Min(100, reductions.Sum(item => item.Horizontal)):0.##}%/縦{Math.Min(100, reductions.Sum(item => item.Vertical)):0.##}%）";
    }

    private static bool TryNormalizeColorHex(string? value, out string normalizedColorHex)
    {
        try
        {
            var color = ColorTranslator.FromHtml(value ?? string.Empty);
            normalizedColorHex = $"#{color.R:X2}{color.G:X2}{color.B:X2}";
            return true;
        }
        catch (ArgumentException)
        {
            normalizedColorHex = string.Empty;
            return false;
        }
    }

    private static bool TryGetColorArgb(string? value, out int argb)
    {
        if (TryNormalizeColorHex(value, out var normalizedColorHex))
        {
            argb = ColorTranslator.FromHtml(normalizedColorHex).ToArgb();
            return true;
        }

        argb = 0;
        return false;
    }

    private void OnColorMatchStrictnessChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        UpdateColorMatchStrictnessText();
        if (_loadingSettings)
        {
            return;
        }

        if (IsColorMonitoringActive)
        {
            OnColorSampleTimerTick(this, EventArgs.Empty);
        }
        RaiseSettingsChanged();
    }

    private void UpdateColorMatchStrictnessText()
    {
        var tolerance = ColorMatchChannelTolerance;
        ColorMatchStrictnessText.Text =
            $"厳しさ {ColorMatchStrictnessSlider.Value:0}%（RGB誤差 ±{tolerance}）";
    }

    private static bool TryReadColorRule(RightStickColorReductionRuleSettings rule, out string error)
    {
        if ((rule.StepReductions ?? new()).Any(step =>
                step.StepNumber < 1 ||
                step.StepNumber > MaximumSteps ||
                !float.IsFinite(step.HorizontalReductionPercent) ||
                step.HorizontalReductionPercent is < 0 or > 100 ||
                !float.IsFinite(step.VerticalReductionPercent) ||
                step.VerticalReductionPercent is < 0 or > 100))
        {
            error = "各ステップの横・縦出力減少率は0～100%で指定してください。";
            return false;
        }

        try
        {
            _ = ColorTranslator.FromHtml(rule.ColorHex);
        }
        catch (ArgumentException)
        {
            error = $"色ルール「{rule.ColorHex}」が有効な色コードではありません。スポイトで色を選び直してください。";
            return false;
        }

        error = string.Empty;
        return true;
    }

    private async Task CaptureOcrRegionFromCurrentScreenAsync()
    {
        try
        {
            var screenshot = await Task.Run(WeaponNameOcrService.CapturePrimaryScreenPng);

            var selectionWindow = new OcrRegionSelectionWindow(screenshot)
            {
                Topmost = true
            };
            if (selectionWindow.ShowDialog() == true)
            {
                _ocrRegionXPercent = selectionWindow.RegionXPercent;
                _ocrRegionYPercent = selectionWindow.RegionYPercent;
                _ocrRegionWidthPercent = selectionWindow.RegionWidthPercent;
                _ocrRegionHeightPercent = selectionWindow.RegionHeightPercent;
                SetOcrRegionText();
                _lastWeaponObservation = string.Empty;
                _sameWeaponObservationCount = 0;
                WeaponOcrStatusText.Text = "ゲーム画面上で選択した範囲をOCR認識範囲に設定しました。";
                RaiseSettingsChanged();
            }
            else
            {
                WeaponOcrStatusText.Text = "認識範囲の選択をキャンセルしました。";
            }
        }
        catch (Exception ex)
        {
            WeaponOcrStatusText.Text = $"ゲーム画面を取得できませんでした。{ex.Message}";
        }

        UiCaptureSuspensionChanged?.Invoke(false);
        UpdateWeaponOcrTimer();
    }

    private void OnChooseScopeRegionClick(object sender, RoutedEventArgs e)
    {
        if (_waitingForScopeRegionHotKey)
        {
            CancelScopeRegionHotKey();
            ScopeRecognitionStatusText.Text = "スコープ範囲の選択をキャンセルしました。";
            return;
        }

        CancelOcrRegionHotKey();
        CancelColorPickHotKey();
        if (!TryRegisterF8HotKey(ScopeRegionHotKeyId))
        {
            ScopeRecognitionStatusText.Text =
                $"F8キーを登録できません。別のアプリが使用中の可能性があります（Windowsエラー {Marshal.GetLastWin32Error()}）。";
            return;
        }

        _waitingForScopeRegionHotKey = true;
        ChooseScopeRegionButton.Content = "F8待機中（取消）";
        UiCaptureSuspensionChanged?.Invoke(true);
        ScopeRecognitionStatusText.Text =
            "ゲーム画面に切り替えてF8を押し、スコープ表示を含む小さな範囲（幅・高さ256ピクセル以内）を選んでください。もう一度ボタンを押すと取消。";
    }

    private async Task CaptureScopeRegionFromCurrentScreenAsync()
    {
        try
        {
            var screenshot = await Task.Run(WeaponNameOcrService.CapturePrimaryScreenPng);
            var selectionWindow = new OcrRegionSelectionWindow(
                screenshot,
                "スコープ形状認識範囲の選択",
                "スコープ表示の形だけを含む小さな範囲（幅・高さ256ピクセル以内）を囲んでください。Enterで確定、Escでキャンセル。")
            {
                Topmost = true
            };
            if (selectionWindow.ShowDialog() == true)
            {
                _scopeRegionXPercent = selectionWindow.RegionXPercent;
                _scopeRegionYPercent = selectionWindow.RegionYPercent;
                _scopeRegionWidthPercent = selectionWindow.RegionWidthPercent;
                _scopeRegionHeightPercent = selectionWindow.RegionHeightPercent;
                _scopeRegionSet = true;
                _scopeRecognitionGeneration++;
                _matchedScopeProfile = null;
                _scopeMismatchConfirmed = false;
                _scopeConfidence = 0;
                _scopeAmbiguous = false;
                _scopeReadError = string.Empty;
                _lastScopeRecognitionTimestamp = 0;
                if (IsScopeMatchRequired && _playbackActive)
                {
                    StopPlaybackAndResetTriggers("スコープ範囲が変わったため、再判定までシーケンスを停止しました。");
                }

                UpdateScopeRegionText();
                ScopeRecognitionStatusText.Text = "スコープ表示範囲を設定しました。倍率形状を登録してください。";
                UpdateColorMonitoring();
                RaiseSettingsChanged();
            }
            else
            {
                ScopeRecognitionStatusText.Text = "スコープ範囲の選択をキャンセルしました。";
            }
        }
        catch (Exception ex)
        {
            ScopeRecognitionStatusText.Text = $"ゲーム画面を取得できませんでした。{ex.Message}";
        }

        UiCaptureSuspensionChanged?.Invoke(false);
        UpdateWeaponOcrTimer();
    }

    private void CancelScopeRegionHotKey(bool keepCaptureSuspended = false)
    {
        if (!_waitingForScopeRegionHotKey)
        {
            return;
        }

        _waitingForScopeRegionHotKey = false;
        ChooseScopeRegionButton.Content = "スコープ表示範囲を選択";
        if (!UnregisterHotKey(_hotKeyWindowHandle, ScopeRegionHotKeyId))
        {
            ScopeRecognitionStatusText.Text =
                $"範囲選択キーの解除に失敗しました（Windowsエラー {Marshal.GetLastWin32Error()}）。";
        }

        if (!keepCaptureSuspended)
        {
            UiCaptureSuspensionChanged?.Invoke(false);
        }
    }

    private void CancelOcrRegionHotKey(bool keepCaptureSuspended = false)
    {
        if (!_waitingForOcrRegionHotKey)
        {
            return;
        }

        _waitingForOcrRegionHotKey = false;
        ChooseOcrRegionButton.Content = "画面上で範囲選択";
        if (!UnregisterHotKey(_hotKeyWindowHandle, OcrRegionHotKeyId))
        {
            WeaponOcrStatusText.Text =
                $"範囲選択キーの解除に失敗しました（Windowsエラー {Marshal.GetLastWin32Error()}）。";
        }

        if (!keepCaptureSuspended)
        {
            UiCaptureSuspensionChanged?.Invoke(false);
        }
    }

    private static bool TryReadPercent(TextBox textBox, out double value) =>
        (double.TryParse(
             textBox.Text,
             System.Globalization.NumberStyles.Float,
             System.Globalization.CultureInfo.InvariantCulture,
             out value) ||
         double.TryParse(
             textBox.Text,
             System.Globalization.NumberStyles.Float,
             System.Globalization.CultureInfo.CurrentCulture,
             out value)) &&
        double.IsFinite(value) && value is >= 0 and <= 100;

    private void SetOcrRegionText()
    {
        OcrRegionXTextBox.Text = _ocrRegionXPercent.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        OcrRegionYTextBox.Text = _ocrRegionYPercent.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        OcrRegionWidthTextBox.Text = _ocrRegionWidthPercent.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        OcrRegionHeightTextBox.Text = _ocrRegionHeightPercent.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
    }

    private static double ClampOcrPosition(double value, double fallback) =>
        double.IsFinite(value) && value is >= 0 and <= 100 ? value : fallback;

    private static double ClampOcrSize(double value, double fallback) =>
        double.IsFinite(value) && value is > 0 and <= 100 ? value : fallback;

    private void UpdateWeaponOcrTimer()
    {
        if (AutoWeaponSwitchCheckBox.IsChecked == true)
        {
            _weaponOcrTimer.Start();
        }
        else
        {
            _weaponOcrTimer.Stop();
        }
    }

    private void OnControlLoaded(object sender, RoutedEventArgs e)
    {
        UpdateWeaponOcrTimer();
        UpdateColorMonitoring();
        if (IsColorMonitoringActive)
        {
            OnColorSampleTimerTick(this, EventArgs.Empty);
        }
    }

    private void OnSettingsPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (Keyboard.FocusedElement is TextBoxBase or Selector or PasswordBox)
        {
            return;
        }

        switch (e.Key)
        {
            case Key.Up:
                SequenceSettingsScrollViewer.LineUp();
                e.Handled = true;
                break;
            case Key.Down:
                SequenceSettingsScrollViewer.LineDown();
                e.Handled = true;
                break;
            case Key.PageUp:
                SequenceSettingsScrollViewer.PageUp();
                e.Handled = true;
                break;
            case Key.PageDown:
                SequenceSettingsScrollViewer.PageDown();
                e.Handled = true;
                break;
        }
    }

    private void OnControlUnloaded(object sender, RoutedEventArgs e)
    {
        CancelOcrRegionHotKey();
        CancelColorPickHotKey();
        CancelScopeRegionHotKey();
        RemoveHotKeyWindowHook();
        UpdateWeaponOcrTimer();
        UpdateColorMonitoring();
    }

    private void OnColorMonitoringModeChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        UpdateColorMonitoring();
        if (IsColorMonitoringActive)
        {
            OnColorSampleTimerTick(this, EventArgs.Empty);
        }
        RaiseSettingsChanged();
    }

    private string SelectedColorMonitoringMode =>
        ColorMonitoringModeSelector.SelectedValue as string == "Always" ? "Always" : "PlaybackOnly";

    private bool IsColorReductionEnabled => ColorReductionEnabledCheckBox.IsChecked == true;

    private bool IsColorMonitoringActive =>
        IsColorReductionEnabled &&
        (SelectedColorMonitoringMode == "Always" || _playbackActive);

    private bool IsScopeReductionEnabled => ScopeReductionEnabledCheckBox.IsChecked == true;
    private bool IsScopeMatchRequired => SequenceRequiresScopeMatchCheckBox.IsChecked == true;

    private string SelectedScopeMonitoringMode =>
        ScopeMonitoringModeSelector.SelectedValue as string == "Always" ? "Always" : "WeaponRecognized";

    private bool IsScopeMonitoringActive =>
        (IsScopeReductionEnabled ||
         IsScopeMatchRequired ||
         (UnmatchedPresetRightStickEnabledCheckBox.IsChecked == true &&
          UnmatchedPresetRightStickScopeOnlyCheckBox.IsChecked == true &&
          AutoWeaponSwitchCheckBox.IsChecked == true)) &&
        (SelectedScopeMonitoringMode == "Always" ||
         _weaponOcrReady ||
         (UnmatchedPresetRightStickEnabledCheckBox.IsChecked == true &&
          UnmatchedPresetRightStickScopeOnlyCheckBox.IsChecked == true &&
          AutoWeaponSwitchCheckBox.IsChecked == true)) &&
        _scopeRegionSet &&
        ScopeReductionProfiles.Any(profile => profile.ShapeTemplateData is { Length: 1024 });

    private string GetColorMonitoringWaitingStatus() =>
        SelectedColorMonitoringMode == "Always"
            ? "停止中：画面の色を監視していません。"
            : "待機中：シーケンス再生中だけ監視します。";

    private void OnScopeSampleTimerTick(object? sender, EventArgs e)
    {
        if (!IsScopeMonitoringActive)
        {
            _scopeMismatchConfirmed = false;
            if (_matchedScopeProfile is not null || _scopeReadError.Length > 0)
            {
                _matchedScopeProfile = null;
                _scopeConfidence = 0;
                _scopeAmbiguous = false;
                _scopeReadError = string.Empty;
                _scopeRecognitionGeneration++;
                RefreshActiveColorReduction();
            }
            UpdateUnmatchedPresetRightStickControl();

            if (IsScopeMatchRequired && _playbackActive)
            {
                StopPlaybackAndResetTriggers("スコープ倍率を判定できないため、シーケンスを停止しました。");
            }

            UpdateScopeWaitingStatus();
            return;
        }

        if (_scopeRecognitionRunning ||
            (_lastScopeRecognitionTimestamp != 0 &&
             Stopwatch.GetElapsedTime(_lastScopeRecognitionTimestamp) <
             TimeSpan.FromSeconds(_scopeRecognitionIntervalSeconds)))
        {
            return;
        }

        Rectangle region;
        try
        {
            region = WeaponNameOcrService.GetPrimaryScreenRegion(
                _scopeRegionXPercent,
                _scopeRegionYPercent,
                _scopeRegionWidthPercent,
                _scopeRegionHeightPercent);
        }
        catch (Exception ex)
        {
            _matchedScopeProfile = null;
            _scopeMismatchConfirmed = IsScopeMatchRequired;
            _scopeReadError = ex.Message;
            RefreshActiveColorReduction();
            UpdateUnmatchedPresetRightStickControl();
            ScopeRecognitionStatusText.Text = $"スコープ範囲を読み取れません: {ex.Message}";
            if (IsScopeMatchRequired && _playbackActive)
            {
                StopPlaybackAndResetTriggers("スコープ範囲を読み取れないため、シーケンスを停止しました。");
            }

            return;
        }

        var profiles = ScopeReductionProfiles
            .Where(profile => profile.ShapeTemplateData is { Length: 1024 })
            .Select(profile => new RightStickScopeReductionProfileSettings
            {
                Name = profile.Name,
                ShapeTemplateData = profile.ShapeTemplateData.ToArray()
            })
            .ToArray();
        if (profiles.Length == 0)
        {
            _scopeMismatchConfirmed = false;
            UpdateScopeWaitingStatus();
            if (IsScopeMatchRequired && _playbackActive)
            {
                StopPlaybackAndResetTriggers("一致判定に使えるスコープ形状がないため、シーケンスを停止しました。");
            }

            return;
        }
        var generation = _scopeRecognitionGeneration;
        _scopeRecognitionRunning = true;
        _lastScopeRecognitionTimestamp = Stopwatch.GetTimestamp();
        _ = MatchScopeShapeAsync(region, profiles, generation);
    }

    private async Task MatchScopeShapeAsync(
        Rectangle region,
        RightStickScopeReductionProfileSettings[] profiles,
        int generation)
    {
        try
        {
            var result = await Task.Run(() =>
            {
                var profile = ScopeShapeMatcher.Match(region, profiles, out var confidence, out var ambiguous);
                return (Profile: profile, Confidence: confidence, Ambiguous: ambiguous);
            });
            if (generation != _scopeRecognitionGeneration || !IsScopeMonitoringActive)
            {
                return;
            }

            _matchedScopeProfile = result.Profile is null
                ? null
                : ScopeReductionProfiles.FirstOrDefault(profile =>
                    string.Equals(profile.Name, result.Profile.Name, StringComparison.Ordinal) &&
                    profile.ShapeTemplateData.AsSpan().SequenceEqual(result.Profile.ShapeTemplateData));
            _scopeConfidence = result.Confidence;
            _scopeAmbiguous = result.Ambiguous;
            _scopeReadError = string.Empty;
            _scopeMismatchConfirmed = _matchedScopeProfile is null;
            RefreshActiveColorReduction();
            UpdateUnmatchedPresetRightStickControl();
            if (IsScopeMatchRequired && _matchedScopeProfile is null && _playbackActive)
            {
                StopPlaybackAndResetTriggers("登録したスコープ形状と一致しないため、シーケンスを停止しました。");
            }

            var reduction = _matchedScopeProfile is null
                ? (Horizontal: 0f, Vertical: 0f)
                : GetScopeReductionsForStep(_playbackActive ? _currentStep + 1 : 1);
            var matchStatus = _matchedScopeProfile is not null
                ? $"判定: {_matchedScopeProfile.Name}（信頼度 {_scopeConfidence:P0}）"
                : _scopeAmbiguous
                    ? $"倍率を特定できません（候補が曖昧、信頼度 {_scopeConfidence:P0}）。減少なし。"
                    : $"登録した倍率と一致しません（信頼度 {_scopeConfidence:P0}）。減少なし。";
            ScopeRecognitionStatusText.Text =
                $"{matchStatus}。ステップ {_currentStep + 1} のスコープ減少: 横 {reduction.Horizontal:0.##}%・縦 {reduction.Vertical:0.##}%。";
        }
        catch (Exception ex)
        {
            if (generation == _scopeRecognitionGeneration && IsScopeMonitoringActive)
            {
                _matchedScopeProfile = null;
                _scopeMismatchConfirmed = IsScopeMatchRequired;
                _scopeConfidence = 0;
                _scopeAmbiguous = false;
                _scopeReadError = ex.Message;
                RefreshActiveColorReduction();
                UpdateUnmatchedPresetRightStickControl();
                ScopeRecognitionStatusText.Text = $"スコープ形状を認識できません。スコープ減少は適用しません: {ex.Message}";
                if (IsScopeMatchRequired && _playbackActive)
                {
                    StopPlaybackAndResetTriggers("スコープ形状を判定できないため、シーケンスを停止しました。");
                }
            }
        }
        finally
        {
            _scopeRecognitionRunning = false;
        }
    }

    private void UpdateScopeWaitingStatus()
    {
        ScopeRecognitionStatusText.Text = !IsScopeReductionEnabled && !IsScopeMatchRequired
            ? "スコープ形状の自動判定は無効です。"
            : SelectedScopeMonitoringMode == "WeaponRecognized" && !_weaponOcrReady
                    ? AutoWeaponSwitchCheckBox.IsChecked == true
                        ? "待機中：武器名OCRで登録済みの武器を認識すると、スコープ形状の判定を開始します。"
                        : "武器認識OCRがオフです。このモードでは倍率認識を開始できません。OCRを有効にするか「常にオン」を選んでください。"
                    : !_scopeRegionSet
                        ? "設定不足：スコープ表示範囲を選択してください。"
                        : !ScopeReductionProfiles.Any(profile => profile.ShapeTemplateData is { Length: 1024 })
                            ? "設定不足：倍率プロファイルを追加し、画面上の形状を登録してください。"
                            : IsScopeMatchRequired && !IsScopeReductionEnabled
                                ? $"スコープ形状を判定しています（{(SelectedScopeMonitoringMode == "Always" ? "常にオン" : "武器認識OCR中")}）。一致時のみシーケンスを再生します。"
                                : $"スコープ形状を判定しています（{(SelectedScopeMonitoringMode == "Always" ? "常にオン" : "武器認識OCR中")}）。減少率はシーケンス再生中のみ適用します。";
    }

    private void UpdateScopeRegionText()
    {
        ScopeMonitorRegionText.Text = _scopeRegionSet
            ? $"X:{_scopeRegionXPercent:0.##}% Y:{_scopeRegionYPercent:0.##}% / 幅:{_scopeRegionWidthPercent:0.##}% 高さ:{_scopeRegionHeightPercent:0.##}%"
            : "範囲未設定";
    }

    private void UpdateColorMonitorLocationText()
    {
        ColorMonitorLocationText.Text = _colorSampleLocationSet
            ? $"X:{_colorSampleXPercent:0.##}% Y:{_colorSampleYPercent:0.##}%"
            : "監視位置未設定";
    }

    private void UpdateColorMonitoring()
    {
        if (IsColorMonitoringActive || IsScopeMonitoringActive)
        {
            _colorSampleTimer.Start();
            OnScopeSampleTimerTick(this, EventArgs.Empty);
            return;
        }

        _colorSampleTimer.Stop();
        _matchedColorArgbValues.Clear();
        _pendingColorArgbValues.Clear();
        _consecutiveColorMatchObservations = 0;
        _consecutiveColorReadFailures = 0;
        _colorReadFailed = false;
        _matchedScopeProfile = null;
        _scopeMismatchConfirmed = false;
        _scopeConfidence = 0;
        _scopeAmbiguous = false;
        _scopeReadError = string.Empty;
        _scopeRecognitionGeneration++;
        if (_activeHorizontalReductionPercent != 0 || _activeVerticalReductionPercent != 0)
        {
            _activeHorizontalReductionPercent = 0;
            _activeVerticalReductionPercent = 0;
            ApplyCurrentStep();
        }

        ColorRecognitionStatusText.Text = IsColorReductionEnabled
            ? GetColorMonitoringWaitingStatus()
            : "色によるスティック出力の減少は無効です。";
        UpdateScopeWaitingStatus();
    }

    private void OnWeaponOcrTimerTick(object? sender, EventArgs e)
    {
        if (AutoWeaponSwitchCheckBox.IsChecked != true || _ocrRecognitionRunning)
        {
            return;
        }

        Rectangle region;
        try
        {
            region = WeaponNameOcrService.GetPrimaryScreenRegion(
                _ocrRegionXPercent,
                _ocrRegionYPercent,
                _ocrRegionWidthPercent,
                _ocrRegionHeightPercent);
        }
        catch (Exception ex)
        {
            HandleOcrFailure(ex, _ocrGeneration);
            return;
        }

        _ocrRecognitionRunning = true;
        var generation = _ocrGeneration;
        _ = RecognizeWeaponNameAsync(region, generation);
    }

    private async Task RecognizeWeaponNameAsync(Rectangle region, int generation)
    {
        try
        {
            var recognizedTexts = await Task.Run(async () =>
            {
                _weaponNameOcrService ??= new WeaponNameOcrService();
                return await _weaponNameOcrService.RecognizeScreenRegionAsync(region);
            });
            await Dispatcher.InvokeAsync(() =>
            {
                if (generation == _ocrGeneration && AutoWeaponSwitchCheckBox.IsChecked == true)
                {
                    ApplyWeaponObservation(recognizedTexts);
                }
            });
        }
        catch (Exception ex)
        {
            await Dispatcher.InvokeAsync(() => HandleOcrFailure(ex, generation));
        }
        finally
        {
            await Dispatcher.InvokeAsync(() => _ocrRecognitionRunning = false);
        }
    }

    private void ApplyWeaponObservation(IReadOnlyList<string> recognizedTexts)
    {
        var matchingPreset = FindMatchingWeaponPreset(
            recognizedTexts,
            out var recognizedText,
            out var ambiguousMatch);
        if (string.IsNullOrEmpty(recognizedText))
        {
            recognizedText = recognizedTexts
                .OrderByDescending(text => NormalizeWeaponName(text).Length)
                .FirstOrDefault() ?? string.Empty;
        }
        var weaponName = NormalizeWeaponName(recognizedText);
        if (weaponName.Length == 0)
        {
            SetWeaponPresetUnmatched(false);
            HandleTransientWeaponOcrMiss(
                "画面から武器名を読み取れないため、シーケンスを停止しました。",
                "武器名を読み取れません。認識範囲を調整してください。");
            return;
        }

        _weaponOcrUnavailable = false;
        if (ambiguousMatch)
        {
            SetWeaponPresetUnmatched(false);
            HandleTransientWeaponOcrMiss(
                "武器名OCRが複数のシーケンスに一致したため、切替を停止しました。",
                $"「{recognizedText.Trim()}」が複数の登録名に一致しました。登録名を具体的にするか、一方の部分一致をオフにしてください。");
            return;
        }

        if (matchingPreset is null)
        {
            _unmatchedWeaponName = recognizedText.Trim();
            CopyUnmatchedWeaponNameButton.IsEnabled = _unmatchedWeaponName.Length > 0;
            SetWeaponPresetUnmatched(true);
            HandleTransientWeaponOcrMiss(
                "未登録の武器名が認識されたため、シーケンスを停止しました。",
                $"未登録の武器名を検出しました（{_unmatchedWeaponName}）。シーケンスを停止しています。");
            return;
        }

        _unmatchedWeaponName = string.Empty;
        CopyUnmatchedWeaponNameButton.IsEnabled = false;
        SetWeaponPresetUnmatched(false);
        _consecutiveOcrMisses = 0;
        if (string.Equals(_lastWeaponObservation, matchingPreset.Id, StringComparison.OrdinalIgnoreCase))
        {
            _sameWeaponObservationCount = Math.Min(_sameWeaponObservationCount + 1, 2);
        }
        else
        {
            _lastWeaponObservation = matchingPreset.Id;
            _sameWeaponObservationCount = 1;
        }

        if (string.Equals(matchingPreset.Id, _activePresetId, StringComparison.OrdinalIgnoreCase))
        {
            if (_sameWeaponObservationCount < 2)
            {
                WeaponOcrStatusText.Text = $"武器「{string.Join("、", GetPresetWeaponNames(matchingPreset))}」を再確認しています。";
                return;
            }

            SetWeaponOcrReady(true);
            WeaponOcrStatusText.Text = $"武器「{string.Join("、", GetPresetWeaponNames(matchingPreset))}」を認識中です。";
            return;
        }

        SetWeaponOcrReady(false);
        StopPlaybackAndResetTriggers("別の武器を認識したため、プリセット切替を確認しています。");

        _loadingSettings = true;
        try
        {
            CommitCurrentPreset();
            _activePresetId = matchingPreset.Id;
            PresetSelector.SelectedValue = matchingPreset.Id;
            LoadPresetIntoEditor(matchingPreset);
            ApplyPresetConfiguration(matchingPreset);
        }
        finally
        {
            _loadingSettings = false;
        }

        SetWeaponOcrReady(true);
        WeaponOcrStatusText.Text = $"武器「{string.Join("、", GetPresetWeaponNames(matchingPreset))}」に合わせて「{matchingPreset.Name}」へ切り替えました。";
        SequenceStatusText.Text = $"OCRで「{matchingPreset.Name}」に切り替えました。再生はトリガーを押し直してください。";
        RaiseSettingsChanged();
    }

    private void OnCopyUnmatchedWeaponNameClick(object sender, RoutedEventArgs e)
    {
        if (string.IsNullOrWhiteSpace(_unmatchedWeaponName))
        {
            return;
        }

        try
        {
            Clipboard.SetText(_unmatchedWeaponName);
            WeaponOcrStatusText.Text = $"未登録の武器名「{_unmatchedWeaponName}」をコピーしました。";
        }
        catch (Exception ex)
        {
            WeaponOcrStatusText.Text = $"武器名をクリップボードへコピーできませんでした: {ex.Message}";
        }
    }

    private RightStickSequencePresetSettings? FindMatchingWeaponPreset(
        IReadOnlyList<string> recognizedTexts,
        out string? matchedText,
        out bool ambiguous)
    {
        var candidates = recognizedTexts
            .Select(text => new { Text = text, NormalizedText = NormalizeWeaponName(text) })
            .Where(item => item.NormalizedText.Length > 0)
            .SelectMany(item => _presets
                .Select(preset => new
                {
                    Preset = preset,
                    Text = item.Text,
                    item.NormalizedText,
                    Names = GetPresetWeaponNames(preset)
                })
                .SelectMany(match => match.Names.Select(name => new
                {
                    match.Preset,
                    match.Text,
                    match.NormalizedText,
                    NormalizedName = NormalizeWeaponName(name)
                }))
                .Where(match => match.NormalizedName.Length > 0 &&
                                (match.NormalizedText == match.NormalizedName ||
                                 (match.Preset.PartialWeaponNameMatch &&
                                  match.NormalizedText.Contains(match.NormalizedName, StringComparison.Ordinal)))));

        var exactMatches = candidates
            .Where(match => match.NormalizedText == match.NormalizedName)
            .GroupBy(match => match.Preset.Id, StringComparer.OrdinalIgnoreCase)
            .Select(group => group.First())
            .ToList();
        if (exactMatches.Count > 0)
        {
            ambiguous = exactMatches.Count > 1;
            var exactMatch = exactMatches[0];
            matchedText = exactMatch.Text;
            return ambiguous ? null : exactMatch.Preset;
        }

        var partialMatches = candidates
            .Where(match => match.Preset.PartialWeaponNameMatch)
            .OrderByDescending(match => match.NormalizedName.Length)
            .ToList();
        if (partialMatches.Count == 0)
        {
            matchedText = string.Empty;
            ambiguous = false;
            return null;
        }

        var longestNameLength = partialMatches[0].NormalizedName.Length;
        var bestMatches = partialMatches
            .TakeWhile(match => match.NormalizedName.Length == longestNameLength)
            .GroupBy(match => match.Preset.Id, StringComparer.OrdinalIgnoreCase)
            .Select(group => group.First())
            .ToList();
        ambiguous = bestMatches.Count > 1;
        matchedText = bestMatches[0].Text;
        return ambiguous ? null : bestMatches[0].Preset;
    }

    private void HandleOcrFailure(Exception exception, int generation)
    {
        if (generation != _ocrGeneration || AutoWeaponSwitchCheckBox.IsChecked != true)
        {
            return;
        }

        SetWeaponPresetUnmatched(false);
        HandleTransientWeaponOcrMiss(
            "武器名OCRに失敗したため、シーケンスを停止しました。",
            $"武器名OCRを一時的に実行できません。{exception.Message}");
    }

    private void HandleTransientWeaponOcrMiss(string stopReason, string status)
    {
        _consecutiveOcrMisses++;
        if (_weaponOcrReady && _consecutiveOcrMisses <= MaximumTransientOcrMisses)
        {
            WeaponOcrStatusText.Text = $"武器名を一時的に読み取れません（{_consecutiveOcrMisses}/{MaximumTransientOcrMisses}）。認識が戻るまで現在のシーケンスを維持します。";
            return;
        }

        _lastWeaponObservation = string.Empty;
        _sameWeaponObservationCount = 0;
        SetWeaponOcrReady(false);
        _weaponOcrUnavailable = true;
        StopPlaybackAndResetTriggers(stopReason);
        WeaponOcrStatusText.Text = status;
        UpdateUnmatchedPresetRightStickControl();
    }

    private static string NormalizeWeaponName(string? value) =>
        string.Concat((value ?? string.Empty).Where(character => !char.IsWhiteSpace(character)))
            .ToUpperInvariant();

    private static List<string> GetPresetWeaponNames(RightStickSequencePresetSettings preset) =>
        (preset.WeaponNameAliases ?? new())
            .Concat(string.IsNullOrWhiteSpace(preset.WeaponName) ? [] : [preset.WeaponName])
            .Select(name => name.Trim())
            .Where(name => name.Length > 0)
            .DistinctBy(NormalizeWeaponName, StringComparer.Ordinal)
            .ToList();

    private static List<string> ParseWeaponNameAliases(string? text) =>
        (text ?? string.Empty)
            .Split([',', '，', ';', '；', '、', '\r', '\n'], StringSplitOptions.RemoveEmptyEntries)
            .Select(name => name.Trim())
            .Where(name => NormalizeWeaponName(name).Length > 0)
            .DistinctBy(NormalizeWeaponName, StringComparer.Ordinal)
            .ToList();

    private static void SetPresetWeaponNames(
        RightStickSequencePresetSettings preset,
        IReadOnlyList<string> weaponNames)
    {
        preset.WeaponNameAliases = weaponNames.ToList();
        preset.WeaponName = weaponNames.FirstOrDefault() ?? string.Empty;
    }

    private void SetWeaponOcrReady(bool ready)
    {
        if (_weaponOcrReady == ready)
        {
            return;
        }

        _weaponOcrReady = ready;
        if (ready)
        {
            _weaponOcrUnavailable = false;
        }
        _scopeRecognitionGeneration++;
        UpdateUnmatchedPresetRightStickControl();
        UpdateColorMonitoring();
    }

    private void SetWeaponPresetUnmatched(bool unmatched)
    {
        if (_weaponPresetUnmatched == unmatched)
        {
            return;
        }

        _weaponPresetUnmatched = unmatched;
        if (unmatched)
        {
            _scopeRecognitionGeneration++;
            _matchedScopeProfile = null;
            _scopeMismatchConfirmed = false;
            _lastScopeRecognitionTimestamp = 0;
            UpdateColorMonitoring();
            OnScopeSampleTimerTick(this, EventArgs.Empty);
        }
        UpdateUnmatchedPresetRightStickControl();
    }

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool RegisterHotKey(IntPtr windowHandle, int id, uint modifiers, uint virtualKey);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnregisterHotKey(IntPtr windowHandle, int id);

    internal void LoadSettings(PadBridgeAppSettings settings)
    {
        _loadingSettings = true;
        try
        {
            LoadSteps(settings.RightStickSequenceSteps, settings.RightStickSequenceStrengthPercent);
            GlobalStrengthTextBox.Text = Math.Clamp(
                float.IsFinite(settings.RightStickSequenceStrengthPercent)
                    ? settings.RightStickSequenceStrengthPercent
                    : 50,
                0, 100).ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);

            _presets.Clear();
            foreach (var preset in (settings.RightStickSequencePresets ?? new())
                         .Where(preset => !string.IsNullOrWhiteSpace(preset.Id))
                         .GroupBy(preset => preset.Id, StringComparer.OrdinalIgnoreCase)
                         .Select(group => group.First()))
            {
                var loadedPreset = preset.Copy();
                loadedPreset.Name = string.IsNullOrWhiteSpace(preset.Name) ? "Sequence" : preset.Name.Trim();
                loadedPreset.WeaponName = preset.WeaponName?.Trim() ?? string.Empty;
                loadedPreset.Steps = CopySteps(preset.Steps);
                _presets.Add(loadedPreset);
            }

            if (_presets.Count == 0)
            {
                _presets.Add(new RightStickSequencePresetSettings
                {
                    Name = "Default",
                    Steps = CopySteps(Steps)
                });
            }

            var activePreset = _presets.FirstOrDefault(
                                   preset => string.Equals(
                                       preset.Id,
                                       settings.RightStickSequenceActivePresetId,
                                       StringComparison.OrdinalIgnoreCase))
                               ?? _presets[0];
            _activePresetId = activePreset.Id;
            PresetSelector.SelectedValue = activePreset.Id;
            LoadPresetIntoEditor(activePreset);

            _ocrRegionXPercent = Math.Min(ClampOcrPosition(settings.WeaponOcrRegionXPercent, 75), 99.99);
            _ocrRegionYPercent = Math.Min(ClampOcrPosition(settings.WeaponOcrRegionYPercent, 75), 99.99);
            _ocrRegionWidthPercent = Math.Min(ClampOcrSize(settings.WeaponOcrRegionWidthPercent, 25), 100 - _ocrRegionXPercent);
            _ocrRegionHeightPercent = Math.Min(ClampOcrSize(settings.WeaponOcrRegionHeightPercent, 25), 100 - _ocrRegionYPercent);
            SetOcrRegionText();
            AutoWeaponSwitchCheckBox.IsChecked = settings.RightStickSequenceAutoSwitchEnabled;
            var storedColorRules = settings.RightStickColorReductionRules ?? new();
            var storedSharedColors = settings.RightStickColorMonitorColors ??
                storedColorRules
                    .Concat((settings.RightStickSequencePresets ?? new())
                        .SelectMany(preset => preset.ColorReductionRules ?? new()))
                    .Select(rule => rule.ColorHex)
                    .ToList();
            SharedColorMonitorColors.Clear();
            foreach (var colorHex in storedSharedColors)
            {
                if (TryNormalizeColorHex(colorHex, out var normalizedColorHex))
                {
                    AddSharedColor(normalizedColorHex);
                }
            }

            var legacyRuleLocation = storedColorRules.FirstOrDefault(rule => rule.MonitorLocationSet);
            _colorSampleLocationSet = settings.RightStickColorSampleLocationSet || legacyRuleLocation is not null;
            _colorSampleXPercent = ClampOcrPosition(
                settings.RightStickColorSampleLocationSet
                    ? settings.RightStickColorSampleXPercent
                    : legacyRuleLocation?.MonitorXPercent ?? 50,
                50);
            _colorSampleYPercent = ClampOcrPosition(
                settings.RightStickColorSampleLocationSet
                    ? settings.RightStickColorSampleYPercent
                    : legacyRuleLocation?.MonitorYPercent ?? 50,
                50);
            UpdateColorMonitorLocationText();
            ColorReductionEnabledCheckBox.IsChecked = settings.RightStickColorReductionEnabled;
            ColorMatchStrictnessSlider.Value = Math.Clamp(settings.RightStickColorMatchStrictnessPercent, 0, 100);
            ColorMonitoringModeSelector.SelectedValue =
                settings.RightStickColorMonitoringMode is "Always" ? "Always" : "PlaybackOnly";
            ColorReductionRules.Clear();
            foreach (var rule in storedColorRules)
            {
                var stepReductions = (rule.StepReductions ?? new())
                    .Where(step => step.StepNumber > 0 &&
                                   step.StepNumber <= MaximumSteps &&
                                   float.IsFinite(step.HorizontalReductionPercent) &&
                                   step.HorizontalReductionPercent is >= 0 and <= 100 &&
                                   float.IsFinite(step.VerticalReductionPercent) &&
                                   step.VerticalReductionPercent is >= 0 and <= 100)
                    .GroupBy(step => step.StepNumber)
                    .Select(group => group.Last())
                    .OrderBy(step => step.StepNumber)
                    .ToList();
                if (stepReductions.Count == 0 &&
                    float.IsFinite(rule.VerticalReductionPercent) &&
                    rule.VerticalReductionPercent is > 0 and <= 100)
                {
                    stepReductions = Enumerable.Range(1, MaximumSteps)
                        .Select(stepNumber => new RightStickColorStepReductionSettings
                        {
                            StepNumber = stepNumber,
                            VerticalReductionPercent = rule.VerticalReductionPercent
                        })
                        .ToList();
                }

                var loadedRule = new RightStickColorReductionRuleSettings
                {
                    ColorHex = string.IsNullOrWhiteSpace(rule.ColorHex) ? "#00FF00" : rule.ColorHex,
                    VerticalReductionPercent = 0,
                    StepReductions = stepReductions,
                    MonitorLocationSet = false,
                    MonitorXPercent = 50,
                    MonitorYPercent = 50,
                    SelectedStepNumber = 1,
                    SelectedStepReductionPercent = stepReductions
                        .FirstOrDefault(step => step.StepNumber == 1)
                        ?.VerticalReductionPercent ?? 0,
                    SelectedStepHorizontalReductionPercent = stepReductions
                        .FirstOrDefault(step => step.StepNumber == 1)
                        ?.HorizontalReductionPercent ?? 0
                };
                ColorReductionRules.Add(loadedRule);
            }
            _scopeRegionSet = settings.RightStickScopeRegionSet;
            _scopeRegionXPercent = Math.Min(ClampOcrPosition(settings.RightStickScopeRegionXPercent, 50), 99.99);
            _scopeRegionYPercent = Math.Min(ClampOcrPosition(settings.RightStickScopeRegionYPercent, 50), 99.99);
            _scopeRegionWidthPercent = Math.Min(
                ClampOcrSize(settings.RightStickScopeRegionWidthPercent, 5),
                100 - _scopeRegionXPercent);
            _scopeRegionHeightPercent = Math.Min(
                ClampOcrSize(settings.RightStickScopeRegionHeightPercent, 5),
                100 - _scopeRegionYPercent);
            UpdateScopeRegionText();
            ScopeReductionEnabledCheckBox.IsChecked = settings.RightStickScopeReductionEnabled;
            SequenceRequiresScopeMatchCheckBox.IsChecked = settings.RightStickSequenceRequiresScopeMatch;
            ScopeMonitoringModeSelector.SelectedValue =
                settings.RightStickScopeMonitoringMode is "Always" ? "Always" : "WeaponRecognized";
            _scopeRecognitionIntervalSeconds = Math.Clamp(
                settings.RightStickScopeRecognitionIntervalSeconds,
                MinimumScopeRecognitionIntervalSeconds,
                MaximumScopeRecognitionIntervalSeconds);
            ScopeRecognitionIntervalTextBox.Text = _scopeRecognitionIntervalSeconds.ToString(
                System.Globalization.CultureInfo.InvariantCulture);
            ScopeReductionProfiles.Clear();
            foreach (var profile in (settings.RightStickScopeReductionProfiles ?? new())
                         .Take(MaximumScopeProfiles))
            {
                var stepReductions = (profile.StepReductions ?? new())
                    .Where(step => step.StepNumber > 0 &&
                                   step.StepNumber <= MaximumSteps &&
                                   float.IsFinite(step.HorizontalReductionPercent) &&
                                   step.HorizontalReductionPercent is >= 0 and <= 100 &&
                                   float.IsFinite(step.VerticalReductionPercent) &&
                                   step.VerticalReductionPercent is >= 0 and <= 100)
                    .GroupBy(step => step.StepNumber)
                    .Select(group => group.Last())
                    .OrderBy(step => step.StepNumber)
                    .ToList();
                var template = profile.ShapeTemplateData is { Length: 1024 }
                    ? profile.ShapeTemplateData.ToArray()
                    : [];
                var loadedProfile = new RightStickScopeReductionProfileSettings
                {
                    Name = string.IsNullOrWhiteSpace(profile.Name)
                        ? $"倍率 {ScopeReductionProfiles.Count + 1}"
                        : profile.Name.Trim(),
                    ShapeTemplateData = template,
                    StepReductions = new ObservableCollection<RightStickScopeStepReductionSettings>(stepReductions),
                    SelectedStepNumber = 1,
                    SelectedStepHorizontalReductionPercent = stepReductions
                        .FirstOrDefault(step => step.StepNumber == 1)
                        ?.HorizontalReductionPercent ?? 0,
                    SelectedStepVerticalReductionPercent = stepReductions
                        .FirstOrDefault(step => step.StepNumber == 1)
                        ?.VerticalReductionPercent ?? 0
                };
                ScopeReductionProfiles.Add(loadedProfile);
            }

            TriggerTypeSelector.SelectedValue = IsKnownTriggerType(settings.RightStickSequenceTriggerType)
                ? settings.RightStickSequenceTriggerType
                : "Keyboard";
            PlaybackModeSelector.SelectedValue =
                settings.RightStickSequencePlaybackMode is "Toggle" ? "Toggle" : "Hold";
            RandomizeSequenceStepsCheckBox.IsChecked = settings.RightStickSequenceRandomizeSteps;
            _gamepadTriggerButtons.Clear();
            foreach (var buttonName in (settings.RightStickSequenceTriggerButtons ?? new())
                         .Concat((settings.RightStickSequenceTriggerButtons?.Count ?? 0) == 0 &&
                                 !string.IsNullOrWhiteSpace(settings.RightStickSequenceTriggerButton)
                             ? [settings.RightStickSequenceTriggerButton]
                             : [])
                         .Distinct(StringComparer.OrdinalIgnoreCase))
            {
                if (Enum.TryParse<GamepadTarget>(buttonName, out var button) &&
                    AvailableGamepadButtons.Any(item => item.Target == button) &&
                    !_gamepadTriggerButtons.Contains(button))
                {
                    _gamepadTriggerButtons.Add(button);
                }
            }
            if (_gamepadTriggerButtons.Count > 0)
            {
                GamepadButtonSelector.SelectedValue = _gamepadTriggerButtons[0].ToString();
            }
            _keyboardTriggerVirtualKeys.Clear();
            var storedTriggerKeys = settings.RightStickSequenceTriggerVirtualKeys ?? new();
            foreach (var virtualKey in storedTriggerKeys
                         .Concat(settings.RightStickSequenceTriggerVirtualKey is int legacyVirtualKey
                             ? [legacyVirtualKey]
                             : [])
                         .Where(virtualKey => virtualKey is > 0 and <= 0xFF)
                         .Distinct())
            {
                _keyboardTriggerVirtualKeys.Add(virtualKey);
            }
            _pressedTriggerVirtualKeys.Clear();
            SequenceEnabledCheckBox.IsChecked = settings.RightStickSequenceEnabled;
            UnmatchedPresetRightStickEnabledCheckBox.IsChecked = settings.UnmatchedPresetRightStickEnabled;
            UnmatchedPresetRightStickDownSlider.Value =
                Math.Clamp(float.IsFinite(settings.UnmatchedPresetRightStickDownPercent)
                    ? settings.UnmatchedPresetRightStickDownPercent
                    : 0f, 0f, 100f);
            UnmatchedPresetRightStickDeadzoneSlider.Value =
                Math.Clamp(float.IsFinite(settings.UnmatchedPresetRightStickVerticalDeadzonePercent)
                    ? settings.UnmatchedPresetRightStickVerticalDeadzonePercent
                    : 0f, 0f, 99f);
            UnmatchedPresetRightStickReductionSlider.Value =
                Math.Clamp(float.IsFinite(settings.UnmatchedPresetRightStickVerticalReductionPercent)
                    ? settings.UnmatchedPresetRightStickVerticalReductionPercent
                    : 0f, 0f, 100f);
            UnmatchedPresetRightStickRandomizeCheckBox.IsChecked =
                settings.UnmatchedPresetRightStickRandomizeDownPercent;
            UnmatchedPresetRightStickDecayCheckBox.IsChecked =
                settings.UnmatchedPresetRightStickDecayDownPercent;
            UnmatchedPresetRightStickDecayRateSlider.Value =
                Math.Clamp(float.IsFinite(settings.UnmatchedPresetRightStickDecayRatePercentPerSecond)
                    ? settings.UnmatchedPresetRightStickDecayRatePercentPerSecond
                    : 0.2f, 0.01f, 10f);
            UnmatchedPresetRightStickDecayRateTextBox.Text =
                UnmatchedPresetRightStickDecayRateSlider.Value.ToString(
                    "0.##", System.Globalization.CultureInfo.InvariantCulture);
            UnmatchedPresetRightStickScopeOnlyCheckBox.IsChecked =
                settings.UnmatchedPresetRightStickScopeOnly;
            foreach (var preset in _presets.Where(preset => preset.ConfigurationVersion != 1))
            {
                CapturePresetConfiguration(preset);
            }

            ApplyPresetConfiguration(activePreset);
            RefreshTriggerControls();
            UpdateSequenceEnabledState();
            UpdateStepIndices();
        }
        finally
        {
            _loadingSettings = false;
        }

        UpdateWeaponOcrTimer();
        UpdateColorMonitoring();
        ApplyUnmatchedPresetRightStickSettings();
        UpdateUnmatchedPresetRightStickControl();
        if (IsColorMonitoringActive)
        {
            OnColorSampleTimerTick(this, EventArgs.Empty);
        }
    }

    internal void SaveSettingsTo(PadBridgeAppSettings settings)
    {
        CommitCurrentPreset();
        settings.RightStickSequenceEnabled = IsSequenceEnabled;
        settings.UnmatchedPresetRightStickEnabled =
            UnmatchedPresetRightStickEnabledCheckBox.IsChecked == true;
        settings.UnmatchedPresetRightStickDownPercent =
            (float)UnmatchedPresetRightStickDownSlider.Value;
        settings.UnmatchedPresetRightStickVerticalDeadzonePercent =
            (float)UnmatchedPresetRightStickDeadzoneSlider.Value;
        settings.UnmatchedPresetRightStickVerticalReductionPercent =
            (float)UnmatchedPresetRightStickReductionSlider.Value;
        settings.UnmatchedPresetRightStickRandomizeDownPercent =
            UnmatchedPresetRightStickRandomizeCheckBox.IsChecked == true;
        settings.UnmatchedPresetRightStickDecayDownPercent =
            UnmatchedPresetRightStickDecayCheckBox.IsChecked == true;
        settings.UnmatchedPresetRightStickDecayRatePercentPerSecond =
            (float)UnmatchedPresetRightStickDecayRateSlider.Value;
        settings.UnmatchedPresetRightStickScopeOnly =
            UnmatchedPresetRightStickScopeOnlyCheckBox.IsChecked == true;
        settings.RightStickSequenceSteps = CopySteps(Steps);
        settings.RightStickSequencePresets = _presets.Select(preset => preset.Copy()).ToList();
        settings.RightStickSequenceActivePresetId = _activePresetId;
        settings.RightStickSequenceAutoSwitchEnabled = AutoWeaponSwitchCheckBox.IsChecked == true;
        settings.WeaponOcrRegionXPercent = _ocrRegionXPercent;
        settings.WeaponOcrRegionYPercent = _ocrRegionYPercent;
        settings.WeaponOcrRegionWidthPercent = _ocrRegionWidthPercent;
        settings.WeaponOcrRegionHeightPercent = _ocrRegionHeightPercent;
        settings.RightStickColorSampleLocationSet = _colorSampleLocationSet;
        settings.RightStickColorSampleXPercent = _colorSampleXPercent;
        settings.RightStickColorSampleYPercent = _colorSampleYPercent;
        settings.RightStickColorMonitorColors = SharedColorMonitorColors.ToList();
        settings.RightStickColorMonitoringMode = SelectedColorMonitoringMode;
        settings.RightStickColorReductionEnabled = IsColorReductionEnabled;
        settings.RightStickColorMatchStrictnessPercent = (int)Math.Round(ColorMatchStrictnessSlider.Value);
        settings.RightStickColorReductionRules = ColorReductionRules
            .Select(rule => new RightStickColorReductionRuleSettings
            {
                ColorHex = rule.ColorHex,
                VerticalReductionPercent = 0,
                MonitorLocationSet = false,
                MonitorXPercent = 50,
                MonitorYPercent = 50,
                StepReductions = (rule.StepReductions ?? new()).Select(step => new RightStickColorStepReductionSettings
                {
                    StepNumber = step.StepNumber,
                    HorizontalReductionPercent = step.HorizontalReductionPercent,
                    VerticalReductionPercent = step.VerticalReductionPercent
                }).ToList()
            })
            .ToList();
        settings.RightStickScopeReductionEnabled = IsScopeReductionEnabled;
        settings.RightStickSequenceRequiresScopeMatch = IsScopeMatchRequired;
        settings.RightStickScopeMonitoringMode = SelectedScopeMonitoringMode;
        settings.RightStickScopeRecognitionIntervalSeconds = _scopeRecognitionIntervalSeconds;
        settings.RightStickScopeRegionSet = _scopeRegionSet;
        settings.RightStickScopeRegionXPercent = _scopeRegionXPercent;
        settings.RightStickScopeRegionYPercent = _scopeRegionYPercent;
        settings.RightStickScopeRegionWidthPercent = _scopeRegionWidthPercent;
        settings.RightStickScopeRegionHeightPercent = _scopeRegionHeightPercent;
        settings.RightStickScopeReductionProfiles = ScopeReductionProfiles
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
        settings.RightStickSequenceStrengthPercent = Steps.Count > 0
            ? Math.Clamp(Steps[0].HorizontalStrengthPercent, 0, 100)
            : 50;
        settings.RightStickSequenceTriggerType = SelectedTriggerType;
        settings.RightStickSequenceTriggerVirtualKey = _keyboardTriggerVirtualKeys.Count > 0
            ? _keyboardTriggerVirtualKeys[0]
            : null;
        settings.RightStickSequenceTriggerVirtualKeys = _keyboardTriggerVirtualKeys.ToList();
        settings.RightStickSequenceTriggerButton = _gamepadTriggerButtons.Count > 0
            ? _gamepadTriggerButtons[0].ToString()
            : string.Empty;
        settings.RightStickSequenceTriggerButtons = _gamepadTriggerButtons
            .Select(button => button.ToString())
            .ToList();
        settings.RightStickSequencePlaybackMode = SelectedPlaybackMode;
        settings.RightStickSequenceRandomizeSteps = RandomizeSequenceStepsCheckBox.IsChecked == true;
    }

    public void ImportSteps(IEnumerable<RightStickSequenceStepSettings> steps, GamepadTarget holdTrigger)
    {
        StopPlaybackAndResetTriggers("リコイル解析からシーケンスを読み込みました。");
        TriggerTypeSelector.SelectedValue = "Gamepad";
        PlaybackModeSelector.SelectedValue = "Hold";
        _gamepadTriggerButtons.Clear();
        _gamepadTriggerButtons.Add(holdTrigger);
        GamepadButtonSelector.SelectedValue = holdTrigger.ToString();
        RefreshTriggerControls();
        _keyboardTriggerDown = false;
        _gamepadTriggerDown = false;
        _pressedTriggerGamepadButtons.Clear();
        Steps.Clear();
        foreach (var step in steps.Take(MaximumSteps))
        {
            Steps.Add(new RightStickSequenceStepSettings
            {
                Direction = AvailableDirections.Any(item => item.Value == step.Direction)
                    ? step.Direction
                    : "DownRight",
                DurationSeconds = double.IsFinite(step.DurationSeconds)
                    ? Math.Clamp(step.DurationSeconds, 0.01, MaximumStepDurationSeconds)
                    : 0.5,
                StrengthPercent = (ResolveStrength(step.HorizontalStrengthPercent, step.StrengthPercent, 50) +
                                   ResolveStrength(step.VerticalStrengthPercent, step.StrengthPercent, 50)) / 2,
                HorizontalStrengthPercent = ResolveStrength(step.HorizontalStrengthPercent, step.StrengthPercent, 50),
                VerticalStrengthPercent = ResolveStrength(step.VerticalStrengthPercent, step.StrengthPercent, 50)
            });
        }

        UpdateStepIndices();
        StepsGrid.SelectedItem = Steps.FirstOrDefault();
        RaiseSettingsChanged();
    }

    public bool HandleKeyboardInput(int virtualKey, bool isDown)
    {
        if (!Dispatcher.CheckAccess())
        {
            _ = Dispatcher.BeginInvoke(() => HandleKeyboardInput(virtualKey, isDown));
            return false;
        }

        if (_capturingKeyboardKey)
        {
            if (!isDown)
            {
                return false;
            }

            _capturingKeyboardKey = false;
            if (virtualKey == KeyInterop.VirtualKeyFromKey(Key.Escape))
            {
                RefreshTriggerControls();
                SequenceStatusText.Text = "キー設定をキャンセルしました。";
                return true;
            }

            if (!IsSequenceEnabled)
            {
                return false;
            }

            if (!_keyboardTriggerVirtualKeys.Contains(virtualKey))
            {
                _keyboardTriggerVirtualKeys.Add(virtualKey);
                }

                _pressedTriggerVirtualKeys.Clear();
                _keyboardTriggerDown = false;
                RefreshTriggerControls();
            SequenceStatusText.Text = $"再生トリガーを {TriggerKeyText.Text} に設定しました。すべてのキーを同時に押すと作動します。";
            RaiseSettingsChanged();
            return true;
        }

        if (isDown && virtualKey == KeyInterop.VirtualKeyFromKey(Key.Escape) && _playbackActive)
        {
            StopPlayback("Escキーでシーケンスを停止しました。");
            return true;
        }

        if (SelectedTriggerType != "Keyboard" || !_keyboardTriggerVirtualKeys.Contains(virtualKey))
        {
            return false;
        }

        if (isDown)
        {
            _pressedTriggerVirtualKeys.Add(virtualKey);
        }
        else
        {
            _pressedTriggerVirtualKeys.Remove(virtualKey);
        }

        var chordIsDown = _keyboardTriggerVirtualKeys.Count > 0 &&
                          _keyboardTriggerVirtualKeys.All(_pressedTriggerVirtualKeys.Contains);
        HandleTriggerInput(chordIsDown, ref _keyboardTriggerDown);
        return true;
    }

    public void HandleMappedButtonInput(GamepadTarget button, bool isDown)
    {
        if (!Dispatcher.CheckAccess())
        {
            _ = Dispatcher.BeginInvoke(() => HandleMappedButtonInput(button, isDown));
            return;
        }

        if (isDown)
        {
            _pressedTriggerGamepadButtons.Add(button);
        }
        else
        {
            _pressedTriggerGamepadButtons.Remove(button);
        }
        UpdateUnmatchedPresetRightStickControl();

        if (IsSequenceEnabled &&
            _canPlayback?.Invoke() == true &&
            SelectedTriggerType == "Gamepad")
        {
            var chordIsDown = _gamepadTriggerButtons.Count > 0 &&
                              _gamepadTriggerButtons.All(_pressedTriggerGamepadButtons.Contains);
            HandleTriggerInput(chordIsDown, ref _gamepadTriggerDown);
        }
    }

    public void StopForConversionShutdown()
    {
        StopPlayback("仮想パッドの変換を停止したため、シーケンスを停止しました。");
        _pressedTriggerVirtualKeys.Clear();
        _pressedTriggerGamepadButtons.Clear();
        _keyboardTriggerDown = false;
        _gamepadTriggerDown = false;
        _suppressTriggersUntilRelease = false;
        UpdateUnmatchedPresetRightStickControl();
    }

    private string SelectedTriggerType =>
        (TriggerTypeSelector.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "Keyboard";

    private string SelectedPlaybackMode =>
        (PlaybackModeSelector.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "Hold";

    private GamepadTarget SelectedGamepadButton =>
        Enum.TryParse<GamepadTarget>(
            (GamepadButtonSelector.SelectedItem as ComboBoxItem)?.Tag?.ToString(),
            out var button)
            ? button
            : GamepadTarget.ButtonA;

    private static string GamepadButtonLabel(GamepadTarget button) =>
        AvailableGamepadButtons.FirstOrDefault(item => item.Target == button).Label ?? button.ToString();

    private bool IsKnownTriggerType(string value) => value is "Keyboard" or "Gamepad";

    private void HandleTriggerInput(bool isDown, ref bool wasDown)
    {
        if (_suppressTriggersUntilRelease)
        {
            wasDown = isDown;
            if (!isDown)
            {
                _suppressTriggersUntilRelease = false;
            }

            return;
        }

        if (wasDown == isDown)
        {
            return;
        }

        wasDown = isDown;
        if (SelectedPlaybackMode == "Hold")
        {
            if (isDown)
            {
                StartPlayback();
            }
            else if (_playbackActive)
            {
                StopPlayback("トリガーを離したためシーケンスを停止しました。");
            }
        }
        else if (isDown)
        {
            if (_playbackActive)
            {
                StopPlayback("トリガーを押したためシーケンスを停止しました。");
            }
            else
            {
                StartPlayback();
            }
        }
    }

    private void OnAddStepClick(object sender, RoutedEventArgs e)
    {
        if (Steps.Count >= MaximumSteps)
        {
            SequenceStatusText.Text = $"ステップは最大 {MaximumSteps} 行までです。";
            return;
        }

        Steps.Add(new RightStickSequenceStepSettings
        {
            StrengthPercent = 50,
            HorizontalStrengthPercent = 50,
            VerticalStrengthPercent = 50
        });
        UpdateStepIndices();
        StepsGrid.SelectedItem = Steps[^1];
        RaiseSettingsChanged();
    }

    private void OnRemoveStepClick(object sender, RoutedEventArgs e)
    {
        if (StepsGrid.SelectedItem is RightStickSequenceStepSettings step)
        {
            Steps.Remove(step);
            UpdateStepIndices();
            RaiseSettingsChanged();
        }
    }

    private bool IsSequenceEnabled => SequenceEnabledCheckBox.IsChecked == true;

    private void StopPlaybackAndResetTriggers(string message)
    {
        var triggerWasDown = _keyboardTriggerDown || _gamepadTriggerDown;
        StopPlayback(message);
        _keyboardTriggerDown = false;
        _gamepadTriggerDown = false;
        _suppressTriggersUntilRelease |= triggerWasDown;
    }

    private static float ResolveStrength(float value, float legacyValue, float fallback) =>
        float.IsFinite(value) && value is >= 0 and <= 100
            ? value
            : float.IsFinite(legacyValue) && legacyValue is >= 0 and <= 100
                ? legacyValue
                : float.IsFinite(fallback)
                    ? Math.Clamp(fallback, 0, 100)
                    : 50;

    private void OnSequenceEnabledChanged(object sender, RoutedEventArgs e)
    {
        UpdateSequenceEnabledState();
        if (!_loadingSettings)
        {
            if (!IsSequenceEnabled)
            {
                StopPlayback("右スティック シーケンスを無効にしました。");
                _pressedTriggerVirtualKeys.Clear();
                _pressedTriggerGamepadButtons.Clear();
                _keyboardTriggerDown = false;
                _gamepadTriggerDown = false;
                _suppressTriggersUntilRelease = false;
            }
            else if (SequenceStatusText is not null)
            {
                SequenceStatusText.Text = "右スティック シーケンスを有効にしました。";
            }

            RaiseSettingsChanged();
        }
    }

    private void UpdateSequenceEnabledState()
    {
        if (StartButton is not null)
        {
            StartButton.IsEnabled = IsSequenceEnabled && !_playbackActive;
        }

        if (TriggerModeHelp is not null && SequenceEnabledCheckBox is not null)
        {
            TriggerModeHelp.Opacity = IsSequenceEnabled ? 1 : 0.55;
        }

        if (SequenceStatusText is not null && !IsSequenceEnabled)
        {
            SequenceStatusText.Text = "右スティック シーケンスは無効です。";
        }
    }

    private void OnApplyGlobalStrengthClick(object sender, RoutedEventArgs e)
    {
        if (!float.TryParse(
                GlobalStrengthTextBox.Text,
                System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture,
                out var strengthPercent) &&
            !float.TryParse(
                GlobalStrengthTextBox.Text,
                System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.CurrentCulture,
                out strengthPercent))
        {
            SequenceStatusText.Text = "全体出力率には0～100の数値を入力してください。";
            return;
        }

        if (!float.IsFinite(strengthPercent) || strengthPercent is < 0 or > 100)
        {
            SequenceStatusText.Text = "全体出力率は0～100%で入力してください。";
            return;
        }

        StepsGrid.CommitEdit(DataGridEditingUnit.Cell, true);
        StepsGrid.CommitEdit(DataGridEditingUnit.Row, true);
        foreach (var step in Steps)
        {
            step.StrengthPercent = strengthPercent;
            step.HorizontalStrengthPercent = strengthPercent;
            step.VerticalStrengthPercent = strengthPercent;
        }

        StepsGrid.Items.Refresh();
        RaiseSettingsChanged();
        SequenceStatusText.Text = $"全{Steps.Count}ステップの出力率を{strengthPercent:0.##}%に設定しました。各行で個別に変更できます。";
    }

    private void OnSequenceMouseRightStickVerticalDeadzoneChanged(object sender, TextChangedEventArgs e)
    {
        if (_loadingSettings ||
            !TryReadBoundedPercent(SequenceMouseRightStickVerticalDeadzoneTextBox, 99, out var value))
        {
            return;
        }

        _mouseRightStickVerticalDeadzonePercent = (float)value;
        UpdateSequenceMouseRightStickVerticalDeadzone();
        RaiseSettingsChanged();
    }

    private void OnSequenceMouseRightStickVerticalDeadzoneLostFocus(object sender, RoutedEventArgs e)
    {
        SequenceMouseRightStickVerticalDeadzoneTextBox.Text =
            _mouseRightStickVerticalDeadzonePercent.ToString(
                "0.##", System.Globalization.CultureInfo.InvariantCulture);
    }

    private void OnSequenceRtReductionChanged(object sender, TextChangedEventArgs e)
    {
        if (_loadingSettings ||
            !TryReadBoundedPercent(SequenceRtReductionTextBox, 100, out var value))
        {
            return;
        }

        _sequenceRtReductionPercent = (float)value;
        UpdateSequenceRightStickRtReduction();
        RaiseSettingsChanged();
    }

    private void OnSequenceRtReductionLostFocus(object sender, RoutedEventArgs e)
    {
        SequenceRtReductionTextBox.Text =
            _sequenceRtReductionPercent.ToString(
                "0.##", System.Globalization.CultureInfo.InvariantCulture);
    }

    private void OnSequenceRtVerticalDeadzoneChanged(object sender, TextChangedEventArgs e)
    {
        if (_loadingSettings ||
            !TryReadBoundedPercent(SequenceRtVerticalDeadzoneTextBox, 99, out var value))
        {
            return;
        }

        _sequenceRtVerticalDeadzonePercent = (float)value;
        UpdateSequenceRightStickRtVerticalDeadzone();
        RaiseSettingsChanged();
    }

    private void OnSequenceRtVerticalDeadzoneLostFocus(object sender, RoutedEventArgs e)
    {
        SequenceRtVerticalDeadzoneTextBox.Text =
            _sequenceRtVerticalDeadzonePercent.ToString(
                "0.##", System.Globalization.CultureInfo.InvariantCulture);
    }

    private void UpdateSequenceRightStickRtReduction() =>
        _snapshot?.SetMouseRightStickRtReduction(_sequenceRtReductionPercent);

    private void UpdateSequenceRightStickRtVerticalDeadzone() =>
        _snapshot?.SetMouseRightStickRtVerticalDeadzone(_sequenceRtVerticalDeadzonePercent);

    private void UpdateSequenceMouseRightStickVerticalDeadzone() =>
        _snapshot?.SetSequenceMouseRightStickVerticalDeadzone(_mouseRightStickVerticalDeadzonePercent);

    private static bool TryReadBoundedPercent(TextBox textBox, double maximum, out double value) =>
        (double.TryParse(
             textBox.Text,
             System.Globalization.NumberStyles.Float,
             System.Globalization.CultureInfo.InvariantCulture,
             out value) ||
         double.TryParse(
             textBox.Text,
             System.Globalization.NumberStyles.Float,
             System.Globalization.CultureInfo.CurrentCulture,
             out value)) &&
        double.IsFinite(value) && value is >= 0 && value <= maximum;

    private void OnStepCellEditEnding(object? sender, DataGridCellEditEndingEventArgs e) =>
        _ = Dispatcher.BeginInvoke(RaiseSettingsChanged, DispatcherPriority.Background);

    private void OnStepRowEditEnding(object? sender, DataGridRowEditEndingEventArgs e) =>
        _ = Dispatcher.BeginInvoke(RaiseSettingsChanged, DispatcherPriority.Background);

    private void OnTriggerSettingsChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        StopPlayback("再生トリガー設定を変更しました。");
        _pressedTriggerVirtualKeys.Clear();
        _pressedTriggerGamepadButtons.Clear();
        _keyboardTriggerDown = false;
        _gamepadTriggerDown = false;
        _suppressTriggersUntilRelease = false;
        RefreshTriggerControls();
        RaiseSettingsChanged();
    }

    private void OnCaptureKeyClick(object sender, RoutedEventArgs e)
    {
        if (SelectedTriggerType != "Keyboard")
        {
            TriggerTypeSelector.SelectedValue = "Keyboard";
        }

        _capturingKeyboardKey = true;
        RefreshTriggerControls();
        SequenceStatusText.Text = "同時押しにするキーを1つ押して追加してください。キー追加を繰り返せます。";
        Keyboard.Focus(CaptureKeyButton);
    }

    private void OnRemoveLastTriggerKeyClick(object sender, RoutedEventArgs e)
    {
        if (_keyboardTriggerVirtualKeys.Count == 0)
        {
            return;
        }

        _keyboardTriggerVirtualKeys.RemoveAt(_keyboardTriggerVirtualKeys.Count - 1);
        _pressedTriggerVirtualKeys.Clear();
        _keyboardTriggerDown = false;
        RefreshTriggerControls();
        RaiseSettingsChanged();
        SequenceStatusText.Text = "最後に追加した再生キーを削除しました。";
    }

    private void OnAddGamepadTriggerButtonClick(object sender, RoutedEventArgs e)
    {
        if (SelectedTriggerType != "Gamepad")
        {
            TriggerTypeSelector.SelectedValue = "Gamepad";
        }

        var button = SelectedGamepadButton;
        if (!_gamepadTriggerButtons.Contains(button))
        {
            _gamepadTriggerButtons.Add(button);
        }

        _pressedTriggerGamepadButtons.Clear();
        _gamepadTriggerDown = false;
        RefreshTriggerControls();
        RaiseSettingsChanged();
        SequenceStatusText.Text =
            $"再生トリガーを {TriggerGamepadButtonText.Text} に設定しました。すべてのボタンを同時に押すと作動します。";
    }

    private void OnRemoveLastGamepadTriggerButtonClick(object sender, RoutedEventArgs e)
    {
        if (_gamepadTriggerButtons.Count == 0)
        {
            return;
        }

        _gamepadTriggerButtons.RemoveAt(_gamepadTriggerButtons.Count - 1);

        if (_gamepadTriggerButtons.Count > 0)
        {
            GamepadButtonSelector.SelectedValue = _gamepadTriggerButtons[0].ToString();
        }
        _pressedTriggerGamepadButtons.Clear();
        _gamepadTriggerDown = false;
        RefreshTriggerControls();
        RaiseSettingsChanged();
        SequenceStatusText.Text = "最後に追加した再生ボタンを削除しました。";
    }

    private void RefreshTriggerControls()
    {
        var keyboardTrigger = SelectedTriggerType == "Keyboard";
        CaptureKeyButton.Visibility = Visibility.Visible;
        CaptureKeyButton.IsEnabled = !_capturingKeyboardKey;
        RemoveLastTriggerKeyButton.Visibility = Visibility.Visible;
        TriggerKeyText.Visibility = Visibility.Visible;
        KeyboardTriggerHelp.Text = keyboardTrigger
            ? "このボタンでキーを1つずつ登録し、表示されたキーを全部同時に押します。"
            : "一覧からボタンを選び、「同時押しボタンを追加」で登録します。登録したボタンを全部同時に押します。";
        GamepadTriggerPanel.Visibility = keyboardTrigger ? Visibility.Collapsed : Visibility.Visible;
        RemoveLastGamepadTriggerButton.IsEnabled = _gamepadTriggerButtons.Count > 0;
        TriggerGamepadButtonText.Text = _gamepadTriggerButtons.Count > 0
            ? string.Join(" + ", _gamepadTriggerButtons.Select(GamepadButtonLabel))
            : "未設定";
        CaptureKeyButton.Content = _capturingKeyboardKey ? "キー入力待ち (Escで取消)" : "同時押しキーを追加";
        RemoveLastTriggerKeyButton.IsEnabled =
            _keyboardTriggerVirtualKeys.Count > 0 && !_capturingKeyboardKey;
        TriggerKeyText.Text = _keyboardTriggerVirtualKeys.Count > 0
            ? string.Join(" + ", _keyboardTriggerVirtualKeys.Select(KeyNameHelper.VirtualKeyToName))
            : "未設定";
    }

    private void OnStartClick(object sender, RoutedEventArgs e) => StartPlayback();

    private void OnRandomizeSequenceStepsClick(object sender, RoutedEventArgs e) =>
        RaiseSettingsChanged();

    private void OnUnmatchedPresetRightStickSliderChanged(
        object sender,
        RoutedPropertyChangedEventArgs<double> e)
    {
        if (!UnmatchedPresetRightStickDownText.IsKeyboardFocusWithin)
        {
            UnmatchedPresetRightStickDownText.Text =
                UnmatchedPresetRightStickDownSlider.Value.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture);
        }
        if (!UnmatchedPresetRightStickDeadzoneText.IsKeyboardFocusWithin)
        {
            UnmatchedPresetRightStickDeadzoneText.Text =
                UnmatchedPresetRightStickDeadzoneSlider.Value.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        }
        if (!UnmatchedPresetRightStickReductionText.IsKeyboardFocusWithin)
        {
            UnmatchedPresetRightStickReductionText.Text =
                UnmatchedPresetRightStickReductionSlider.Value.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        }
        ApplyUnmatchedPresetRightStickSettings();
    }

    private void OnUnmatchedPresetRightStickTextChanged(object sender, TextChangedEventArgs e)
    {
        if (_loadingSettings || sender is not TextBox textBox ||
            !double.TryParse(
                textBox.Text,
                System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture,
                out var value) ||
            !double.IsFinite(value))
        {
            return;
        }

        var slider = textBox == UnmatchedPresetRightStickDownText
            ? UnmatchedPresetRightStickDownSlider
            : textBox == UnmatchedPresetRightStickDeadzoneText
                ? UnmatchedPresetRightStickDeadzoneSlider
                : UnmatchedPresetRightStickReductionSlider;
        if (value < slider.Minimum || value > slider.Maximum)
        {
            return;
        }

        slider.Value = value;
        ApplyUnmatchedPresetRightStickSettings();
    }

    private void OnUnmatchedPresetRightStickTextLostFocus(object sender, RoutedEventArgs e)
    {
        if (sender is not TextBox textBox)
        {
            return;
        }

        var slider = textBox == UnmatchedPresetRightStickDownText
            ? UnmatchedPresetRightStickDownSlider
            : textBox == UnmatchedPresetRightStickDeadzoneText
                ? UnmatchedPresetRightStickDeadzoneSlider
                : UnmatchedPresetRightStickReductionSlider;
        textBox.Text = slider.Value.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture);
    }

    private void OnUnmatchedPresetRightStickDecayRateSliderChanged(
        object sender,
        RoutedPropertyChangedEventArgs<double> e)
    {
        if (_loadingSettings)
        {
            return;
        }

        if (!UnmatchedPresetRightStickDecayRateTextBox.IsKeyboardFocusWithin)
        {
            UnmatchedPresetRightStickDecayRateTextBox.Text =
                UnmatchedPresetRightStickDecayRateSlider.Value.ToString(
                    "0.##", System.Globalization.CultureInfo.InvariantCulture);
        }

        ApplyUnmatchedPresetRightStickSettings();
    }

    private void OnUnmatchedPresetRightStickDecayRateTextChanged(object sender, TextChangedEventArgs e)
    {
        if (_loadingSettings ||
            !double.TryParse(
                UnmatchedPresetRightStickDecayRateTextBox.Text,
                System.Globalization.NumberStyles.Float,
                System.Globalization.CultureInfo.InvariantCulture,
                out var value) ||
            !double.IsFinite(value) ||
            value is < 0.01 or > 10)
        {
            return;
        }

        UnmatchedPresetRightStickDecayRateSlider.Value = value;
        ApplyUnmatchedPresetRightStickSettings();
    }

    private void OnUnmatchedPresetRightStickDecayRateTextLostFocus(object sender, RoutedEventArgs e)
    {
        UnmatchedPresetRightStickDecayRateTextBox.Text =
            UnmatchedPresetRightStickDecayRateSlider.Value.ToString(
                "0.##", System.Globalization.CultureInfo.InvariantCulture);
    }

    private void OnUnmatchedPresetRightStickSettingsChanged(object sender, RoutedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        UpdateColorMonitoring();
        if (IsScopeMonitoringActive)
        {
            OnScopeSampleTimerTick(this, EventArgs.Empty);
        }
        ApplyUnmatchedPresetRightStickSettings();
    }

    private void OnUnmatchedPresetScopeOnlyChanged(object sender, RoutedEventArgs e)
    {
        if (_loadingSettings)
        {
            return;
        }

        _scopeRecognitionGeneration++;
        _matchedScopeProfile = null;
        _scopeMismatchConfirmed = false;
        _lastScopeRecognitionTimestamp = 0;
        UpdateColorMonitoring();
        OnScopeSampleTimerTick(this, EventArgs.Empty);
        ApplyUnmatchedPresetRightStickSettings();
    }

    private void ApplyUnmatchedPresetRightStickSettings()
    {
        if (_loadingSettings)
        {
            return;
        }

        UpdateUnmatchedPresetRightStickControl();
        RaiseSettingsChanged();
    }

    private void UpdateUnmatchedPresetRightStickControl()
    {
        if (_snapshot is null || UnmatchedPresetRightStickEnabledCheckBox is null)
        {
            return;
        }

        var triggersHeld = _pressedTriggerGamepadButtons.Contains(GamepadTarget.LeftTrigger) &&
                           _pressedTriggerGamepadButtons.Contains(GamepadTarget.RightTrigger);
        var scopeMismatchFallback = IsScopeMatchRequired &&
                                    (_weaponOcrReady || _weaponOcrUnavailable) &&
                                    (_scopeMismatchConfirmed || _weaponOcrUnavailable);
        var isUnmatchedPreset = AutoWeaponSwitchCheckBox.IsChecked == true &&
                                (_weaponPresetUnmatched || _weaponOcrUnavailable || scopeMismatchFallback);
        var scopeRequirementMet =
            UnmatchedPresetRightStickScopeOnlyCheckBox.IsChecked != true ||
            _matchedScopeProfile is not null ||
            scopeMismatchFallback;
        var active = UnmatchedPresetRightStickEnabledCheckBox.IsChecked == true &&
                     isUnmatchedPreset &&
                     !_playbackActive &&
                     triggersHeld &&
                     scopeRequirementMet;
        UnmatchedPresetRightStickStatusText.Text =
            UnmatchedPresetRightStickEnabledCheckBox.IsChecked != true
                ? "縦補助はオフです。"
                : AutoWeaponSwitchCheckBox.IsChecked != true
                    ? "縦補助には武器名OCRの自動切替をオンにしてください。"
                    : active
                        ? "縦補助は動作中です（RT＋LTホールド）。右スティックに下向き入力を送っています。"
                        : _playbackActive
                            ? "シーケンス再生中のため、未一致時縦補助は待機しています。"
                            : !isUnmatchedPreset
                                ? _weaponOcrReady
                                    ? "登録済み武器を認識中です。"
                                    : "武器OCRの判定待ちです。読み取り不能が確定すると未登録扱いになります。"
                                : !scopeRequirementMet
                                    ? "スコープ形状の一致待ちです（登録スコープ形状を認識中のみ適用がオン）。"
                                    : !triggersHeld
                                        ? "未登録扱いです。変換されたRTとLTを同時にホールドしてください。"
                                        : "縦補助を有効化しています。";
        _snapshot.SetUnmatchedPresetRightStickControl(
            active,
            (float)UnmatchedPresetRightStickDownSlider.Value,
            UnmatchedPresetRightStickRandomizeCheckBox.IsChecked == true,
            UnmatchedPresetRightStickDecayCheckBox.IsChecked == true,
            (float)UnmatchedPresetRightStickDecayRateSlider.Value,
            (float)UnmatchedPresetRightStickDeadzoneSlider.Value,
            (float)UnmatchedPresetRightStickReductionSlider.Value);
    }

    private void StartPlayback()
    {
        if (!IsSequenceEnabled)
        {
            SequenceStatusText.Text = "右スティック シーケンスが無効です。有効にしてから再生してください。";
            return;
        }

        if (IsScopeMatchRequired &&
            (!IsScopeMonitoringActive || _matchedScopeProfile is null))
        {
            _lastScopeRecognitionTimestamp = 0;
            OnScopeSampleTimerTick(this, EventArgs.Empty);
            SequenceStatusText.Text = GetScopeMatchBlockingMessage();
            return;
        }

        if (AutoWeaponSwitchCheckBox.IsChecked == true && !_weaponOcrReady)
        {
            SequenceStatusText.Text = "登録済みの武器名を認識するまでシーケンスを再生できません。";
            return;
        }

        if (_playbackActive)
        {
            return;
        }

        if (_canPlayback?.Invoke() != true)
        {
            SequenceStatusText.Text = "先に仮想パッドを接続してください。";
            return;
        }

        if (Steps.Count is < 1 or > MaximumSteps)
        {
            SequenceStatusText.Text = $"再生には1～{MaximumSteps}行のステップが必要です。";
            return;
        }

        if (SelectedTriggerType == "Keyboard" && _keyboardTriggerVirtualKeys.Count == 0)
        {
            SequenceStatusText.Text = "キーボード再生を使う場合は、先に再生キーを追加してください。";
            return;
        }

        if (SelectedTriggerType == "Gamepad" && _gamepadTriggerButtons.Count == 0)
        {
            SequenceStatusText.Text = "ゲームパッド再生を使う場合は、先に再生ボタンを追加してください。";
            return;
        }

        for (var index = 0; index < Steps.Count; index++)
        {
            var step = Steps[index];
            if (!double.IsFinite(step.DurationSeconds) ||
                step.DurationSeconds <= 0 ||
                step.DurationSeconds > MaximumStepDurationSeconds ||
                !float.IsFinite(step.HorizontalStrengthPercent) ||
                step.HorizontalStrengthPercent is < 0 or > 100 ||
                !float.IsFinite(step.VerticalStrengthPercent) ||
                step.VerticalStrengthPercent is < 0 or > 100 ||
                !AvailableDirections.Any(option => option.Value == step.Direction))
            {
                SequenceStatusText.Text = $"ステップ {index + 1} の方向、秒数、横・縦出力率が正しくありません。秒数は0より大きく{MaximumStepDurationSeconds:0}以下、出力率は各0～100%にしてください。";
                return;
            }
        }

        _activeSteps = Steps.Select(step =>
        {
            var direction = AvailableDirections.First(option => option.Value == step.Direction);
            var duration = step.DurationSeconds;
            var horizontalStrength = step.HorizontalStrengthPercent;
            var verticalStrength = step.VerticalStrengthPercent;
            if (RandomizeSequenceStepsCheckBox.IsChecked == true)
            {
                duration = Math.Min(MaximumStepDurationSeconds, duration + Random.Shared.Next(1, 10) / 1000d);
                horizontalStrength = Math.Min(100, horizontalStrength + Random.Shared.Next(1, 6) / 100f);
                verticalStrength = Math.Min(100, verticalStrength + Random.Shared.Next(1, 6) / 100f);
            }

            return new TimedVectorStep(
                duration,
                Math.Sign(direction.X),
                Math.Sign(direction.Y),
                horizontalStrength / 100f,
                verticalStrength / 100f);
        }).ToArray();
        _currentStep = 0;
        _currentStepStart = 0;
        _playbackActive = true;
        _playbackClock.Restart();
        StopButton.IsEnabled = true;
        StartButton.IsEnabled = false;
        UpdateUnmatchedPresetRightStickControl();
        _activeHorizontalReductionPercent = 0;
        _activeVerticalReductionPercent = 0;
        UpdateColorMonitoring();
        if (IsColorMonitoringActive)
        {
            OnColorSampleTimerTick(this, EventArgs.Empty);
        }

        ApplyCurrentStep();
        _playbackTimer.Start();
        SequenceStatusText.Text = $"シーケンスを再生中です（{_activeSteps.Length} ステップ）。Escで停止できます。";
    }

    private string GetScopeMatchBlockingMessage()
    {
        if (!_scopeRegionSet)
        {
            return "シーケンスを開始できません。先にスコープ表示範囲を選択してください。";
        }

        if (!ScopeReductionProfiles.Any(profile => profile.ShapeTemplateData is { Length: 1024 }))
        {
            return "シーケンスを開始できません。一致判定用の倍率形状を登録してください。";
        }

        if (SelectedScopeMonitoringMode == "WeaponRecognized" && !_weaponOcrReady)
        {
            return "シーケンスを開始できません。武器認識OCRで武器を認識するか、倍率認識を「常にオン」にしてください。";
        }

        return _scopeRecognitionRunning
            ? "スコープ形状を判定中です。一致が確認されてからシーケンスを開始してください。"
            : "登録したスコープ形状と一致していないため、シーケンスを開始できません。";
    }

    private void OnStopClick(object sender, RoutedEventArgs e) =>
        StopPlayback("シーケンスを手動で停止しました。");

    private void OnPlaybackTick(object? sender, EventArgs e)
    {
        if (!_playbackActive)
        {
            _playbackTimer.Stop();
            return;
        }

        var elapsed = _playbackClock.Elapsed.TotalSeconds;
        var previousStep = _currentStep;
        while (_currentStep < _activeSteps.Length &&
               elapsed >= _currentStepStart + _activeSteps[_currentStep].DurationSeconds)
        {
            _currentStepStart += _activeSteps[_currentStep].DurationSeconds;
            _currentStep++;
        }

        if (_currentStep >= _activeSteps.Length)
        {
            StopPlayback("シーケンスが完了しました。右スティックを中央に戻しました。");
            return;
        }

        if (previousStep != _currentStep)
        {
            RefreshActiveColorReduction();
        }
        ApplyCurrentStep();
    }

    private void ApplyCurrentStep()
    {
        if (_snapshot is null || _currentStep >= _activeSteps.Length)
        {
            return;
        }

        var step = _activeSteps[_currentStep];
        var horizontalStrength = Math.Max(0, step.HorizontalStrength * 100 - _activeHorizontalReductionPercent) / 100;
        var verticalStrength = Math.Max(0, step.VerticalStrength * 100 - _activeVerticalReductionPercent) / 100;
        _snapshot.SetRightStickSequence((float)(step.X * horizontalStrength), (float)(step.Y * verticalStrength));
    }

    private void StopPlayback(string message)
    {
        _playbackTimer.Stop();
        _playbackClock.Stop();
        _playbackActive = false;
        UpdateUnmatchedPresetRightStickControl();
        _activeHorizontalReductionPercent = 0;
        _activeVerticalReductionPercent = 0;
        UpdateColorMonitoring();
        _activeSteps = [];
        _snapshot?.SetRightStickSequence(0, 0);
        if (StopButton is not null)
        {
            StopButton.IsEnabled = false;
            StartButton.IsEnabled = IsSequenceEnabled;
        }

        if (SequenceStatusText is not null)
        {
            SequenceStatusText.Text = message;
        }
    }

    private void UpdateStepIndices()
    {
        for (var index = 0; index < Steps.Count; index++)
        {
            Steps[index].Index = index + 1;
        }

        SequenceStepNumbers.Clear();
        for (var index = 1; index <= Steps.Count; index++)
        {
            SequenceStepNumbers.Add(index);
        }
        foreach (var rule in ColorReductionRules)
        {
            if (rule.SelectedStepNumber > Steps.Count && Steps.Count > 0)
            {
                rule.SelectedStepNumber = Steps.Count;
            }
        }
        ColorReductionRulesList?.Items.Refresh();
    }

    private void RaiseSettingsChanged()
    {
        if (!_loadingSettings)
        {
            SettingsChanged?.Invoke(this, EventArgs.Empty);
        }
    }

    public sealed record DirectionOption(string Value, string Label, float X, float Y);
    private readonly record struct TimedVectorStep(
        double DurationSeconds,
        float X,
        float Y,
        float HorizontalStrength,
        float VerticalStrength);
}
