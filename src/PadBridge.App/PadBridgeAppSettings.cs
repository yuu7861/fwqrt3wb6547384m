using System.Collections.ObjectModel;
using System.ComponentModel;
using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace PadBridge.App;

internal sealed class PadBridgeAppSettings
{
    public string ThemeColorHex { get; set; } = "#62D7FF";
    public string BackgroundColorHex { get; set; } = "#11151D";
    public string BackgroundImageFileName { get; set; } = string.Empty;
    public int BackgroundBlurPercent { get; set; }
    public bool AimmyUsePadBridgeRightStick { get; set; }
    public bool RtStatusOverlayEnabled { get; set; }
    public bool RightStickSequenceEnabled { get; set; } = true;
    public bool UnmatchedPresetRightStickEnabled { get; set; }
    public float UnmatchedPresetRightStickDownPercent { get; set; }
    public float UnmatchedPresetRightStickVerticalDeadzonePercent { get; set; }
    public float UnmatchedPresetRightStickVerticalReductionPercent { get; set; }
    public bool UnmatchedPresetRightStickRandomizeDownPercent { get; set; } = true;
    public bool UnmatchedPresetRightStickDecayDownPercent { get; set; }
    public float UnmatchedPresetRightStickDecayRatePercentPerSecond { get; set; } = 0.2f;
    public bool UnmatchedPresetRightStickScopeOnly { get; set; } = true;
    public List<RightStickSequenceStepSettings> RightStickSequenceSteps { get; set; } = new();
    public List<RightStickSequencePresetSettings> RightStickSequencePresets { get; set; } = new();
    public string RightStickSequenceActivePresetId { get; set; } = string.Empty;
    public bool RightStickSequenceAutoSwitchEnabled { get; set; }
    public double WeaponOcrRegionXPercent { get; set; } = 75;
    public double WeaponOcrRegionYPercent { get; set; } = 75;
    public double WeaponOcrRegionWidthPercent { get; set; } = 25;
    public double WeaponOcrRegionHeightPercent { get; set; } = 25;
    public bool RightStickColorSampleLocationSet { get; set; }
    public double RightStickColorSampleXPercent { get; set; } = 50;
    public double RightStickColorSampleYPercent { get; set; } = 50;
    public List<string>? RightStickColorMonitorColors { get; set; }
    public string RightStickColorMonitoringMode { get; set; } = "PlaybackOnly";
    public bool RightStickColorReductionEnabled { get; set; } = true;
    public int RightStickColorMatchStrictnessPercent { get; set; } = 80;
    public List<RightStickColorReductionRuleSettings> RightStickColorReductionRules { get; set; } = new();
    public bool RightStickScopeReductionEnabled { get; set; }
    public bool RightStickSequenceRequiresScopeMatch { get; set; }
    public string RightStickScopeMonitoringMode { get; set; } = "WeaponRecognized";
    public int RightStickScopeRecognitionIntervalSeconds { get; set; } = 5;
    public bool RightStickScopeRegionSet { get; set; }
    public double RightStickScopeRegionXPercent { get; set; }
    public double RightStickScopeRegionYPercent { get; set; }
    public double RightStickScopeRegionWidthPercent { get; set; }
    public double RightStickScopeRegionHeightPercent { get; set; }
    public List<RightStickScopeReductionProfileSettings> RightStickScopeReductionProfiles { get; set; } = new();
    public float RightStickSequenceStrengthPercent { get; set; } = 50f;
    public string RightStickSequenceTriggerType { get; set; } = "Keyboard";
    public int? RightStickSequenceTriggerVirtualKey { get; set; }
    public List<int> RightStickSequenceTriggerVirtualKeys { get; set; } = new();
    public string RightStickSequenceTriggerButton { get; set; } = string.Empty;
    public List<string> RightStickSequenceTriggerButtons { get; set; } = new();
    public string RightStickSequencePlaybackMode { get; set; } = "Hold";
    public bool RightStickSequenceRandomizeSteps { get; set; }
    public string RightStickJitterPattern { get; set; } = "Diagonal";
    public float RightStickJitterStrengthPercent { get; set; } = 10f;
    public float RightStickJitterDirectionChangesPerSecond { get; set; } = 8f;
    public string RightStickJitterTriggerButton { get; set; } = "ButtonA";
    public bool RightStickJitterEnabled { get; set; }
    public string RightStickJitterMode { get; set; } = "StickOutput";
    public string RecoilAnalysisImagePath { get; set; } = string.Empty;
    public string RecoilAnalysisVideoPath { get; set; } = string.Empty;
    public List<RecoilAnalysisPointSettings> RecoilAnalysisPoints { get; set; } = new();
    public string RecoilAnalysisTriggerButton { get; set; } = "ButtonA";
    public double RecoilAnalysisVideoSpeed { get; set; } = 1.0;
    public double RecoilAnalysisVideoZoom { get; set; } = 1.0;
}

public sealed class RightStickColorReductionRuleSettings
{
    public string ColorHex { get; set; } = "#00FF00";
    public float VerticalReductionPercent { get; set; }
    public List<RightStickColorStepReductionSettings> StepReductions { get; set; } = new();
    public bool MonitorLocationSet { get; set; }
    public double MonitorXPercent { get; set; } = 50;
    public double MonitorYPercent { get; set; } = 50;
    [JsonIgnore]
    public int SelectedStepNumber { get; set; } = 1;
    [JsonIgnore]
    public float SelectedStepReductionPercent { get; set; }
    [JsonIgnore]
    public float SelectedStepHorizontalReductionPercent { get; set; }
}

public sealed class RightStickColorStepReductionSettings
{
    public int StepNumber { get; set; }
    public float HorizontalReductionPercent { get; set; }
    public float VerticalReductionPercent { get; set; }
}

public sealed class RightStickScopeReductionProfileSettings : INotifyPropertyChanged
{
    private byte[] _shapeTemplateData = [];
    private BitmapSource? _shapeTemplatePreview;
    private int _selectedStepNumber = 1;
    private float _selectedStepHorizontalReductionPercent;
    private float _selectedStepVerticalReductionPercent;

    public string Name { get; set; } = string.Empty;
    public byte[] ShapeTemplateData
    {
        get => _shapeTemplateData;
        set
        {
            if (ReferenceEquals(_shapeTemplateData, value))
            {
                return;
            }

            _shapeTemplateData = value;
            _shapeTemplatePreview = null;
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(ShapeTemplateSet)));
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(ShapeTemplateStatus)));
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(ShapeTemplatePreview)));
        }
    }
    public ObservableCollection<RightStickScopeStepReductionSettings> StepReductions { get; set; } = new();
    [JsonIgnore]
    public int SelectedStepNumber
    {
        get => _selectedStepNumber;
        set => SetProperty(ref _selectedStepNumber, value);
    }
    [JsonIgnore]
    public float SelectedStepHorizontalReductionPercent
    {
        get => _selectedStepHorizontalReductionPercent;
        set => SetProperty(ref _selectedStepHorizontalReductionPercent, value);
    }
    [JsonIgnore]
    public float SelectedStepVerticalReductionPercent
    {
        get => _selectedStepVerticalReductionPercent;
        set => SetProperty(ref _selectedStepVerticalReductionPercent, value);
    }
    [JsonIgnore]
    public bool ShapeTemplateSet => ShapeTemplateData is { Length: 1024 };
    [JsonIgnore]
    public string ShapeTemplateStatus => ShapeTemplateSet ? "形状登録済み" : "形状未登録";
    [JsonIgnore]
    public BitmapSource? ShapeTemplatePreview
    {
        get
        {
            if (!ShapeTemplateSet)
            {
                return null;
            }

            if (_shapeTemplatePreview is null)
            {
                var pixels = ShapeTemplateData
                    .Select(value => value == 0 ? (byte)0 : (byte)255)
                    .ToArray();
                _shapeTemplatePreview = BitmapSource.Create(
                    32, 32, 96, 96, PixelFormats.Gray8, null, pixels, 32);
                _shapeTemplatePreview.Freeze();
            }

            return _shapeTemplatePreview;
        }
    }

    public event PropertyChangedEventHandler? PropertyChanged;

    private void SetProperty<T>(ref T field, T value, [System.Runtime.CompilerServices.CallerMemberName] string? propertyName = null)
    {
        if (EqualityComparer<T>.Default.Equals(field, value))
        {
            return;
        }

        field = value;
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(propertyName));
    }
}

public sealed class RightStickScopeStepReductionSettings
{
    public int StepNumber { get; set; }
    public float HorizontalReductionPercent { get; set; }
    public float VerticalReductionPercent { get; set; }
}

public sealed class RightStickSequencePresetSettings
{
    public int ConfigurationVersion { get; set; }
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Name { get; set; } = "Default";
    public string WeaponName { get; set; } = string.Empty;
    public List<string> WeaponNameAliases { get; set; } = new();
    public bool PartialWeaponNameMatch { get; set; }
    public List<RightStickSequenceStepSettings> Steps { get; set; } = new();
    public bool RandomizeSteps { get; set; }
    public float MouseRightStickVerticalDeadzonePercent { get; set; }
    [JsonPropertyName("RightStickSequenceRtReductionPercent")]
    public float MouseRightStickRtReductionPercent { get; set; }
    public float MouseRightStickRtVerticalDeadzonePercent { get; set; }
    public bool ColorReductionEnabled { get; set; } = true;
    public string ColorMonitoringMode { get; set; } = "PlaybackOnly";
    public int ColorMatchStrictnessPercent { get; set; } = 80;
    public bool ColorSampleLocationSet { get; set; }
    public double ColorSampleXPercent { get; set; } = 50;
    public double ColorSampleYPercent { get; set; } = 50;
    public List<RightStickColorReductionRuleSettings> ColorReductionRules { get; set; } = new();
    public bool ScopeReductionEnabled { get; set; }
    public bool RequiresScopeMatch { get; set; }
    public string ScopeMonitoringMode { get; set; } = "WeaponRecognized";
    public int ScopeRecognitionIntervalSeconds { get; set; } = 5;
    public bool ScopeRegionSet { get; set; }
    public double ScopeRegionXPercent { get; set; } = 50;
    public double ScopeRegionYPercent { get; set; } = 50;
    public double ScopeRegionWidthPercent { get; set; } = 5;
    public double ScopeRegionHeightPercent { get; set; } = 5;
    public List<RightStickScopeReductionProfileSettings> ScopeReductionProfiles { get; set; } = new();

    public RightStickSequencePresetSettings Copy() => new()
    {
        ConfigurationVersion = ConfigurationVersion,
        Id = Id,
        Name = Name,
        WeaponName = WeaponName,
        WeaponNameAliases = (WeaponNameAliases ?? new()).ToList(),
        PartialWeaponNameMatch = PartialWeaponNameMatch,
        Steps = (Steps ?? new()).Select(step => new RightStickSequenceStepSettings
        {
            Direction = step.Direction,
            DurationSeconds = step.DurationSeconds,
            StrengthPercent = step.StrengthPercent,
            HorizontalStrengthPercent = step.HorizontalStrengthPercent,
            VerticalStrengthPercent = step.VerticalStrengthPercent
        }).ToList(),
        RandomizeSteps = RandomizeSteps,
        MouseRightStickVerticalDeadzonePercent = MouseRightStickVerticalDeadzonePercent,
        MouseRightStickRtReductionPercent = MouseRightStickRtReductionPercent,
        MouseRightStickRtVerticalDeadzonePercent = MouseRightStickRtVerticalDeadzonePercent,
        ColorReductionEnabled = ColorReductionEnabled,
        ColorMonitoringMode = ColorMonitoringMode,
        ColorMatchStrictnessPercent = ColorMatchStrictnessPercent,
        ColorSampleLocationSet = ColorSampleLocationSet,
        ColorSampleXPercent = ColorSampleXPercent,
        ColorSampleYPercent = ColorSampleYPercent,
        ColorReductionRules = (ColorReductionRules ?? new()).Select(rule => new RightStickColorReductionRuleSettings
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
        }).ToList(),
        ScopeReductionEnabled = ScopeReductionEnabled,
        RequiresScopeMatch = RequiresScopeMatch,
        ScopeMonitoringMode = ScopeMonitoringMode,
        ScopeRecognitionIntervalSeconds = ScopeRecognitionIntervalSeconds,
        ScopeRegionSet = ScopeRegionSet,
        ScopeRegionXPercent = ScopeRegionXPercent,
        ScopeRegionYPercent = ScopeRegionYPercent,
        ScopeRegionWidthPercent = ScopeRegionWidthPercent,
        ScopeRegionHeightPercent = ScopeRegionHeightPercent,
        ScopeReductionProfiles = (ScopeReductionProfiles ?? new()).Select(profile => new RightStickScopeReductionProfileSettings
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
        }).ToList()
    };
}

public sealed class RecoilAnalysisPointSettings : INotifyPropertyChanged
{
    private int _index;
    private double _x;
    private double _y;
    private long _timeMilliseconds;
    private float _strengthPercent = 50f;

    public double X
    {
        get => _x;
        set => SetProperty(ref _x, value);
    }

    public double Y
    {
        get => _y;
        set => SetProperty(ref _y, value);
    }

    public long TimeMilliseconds
    {
        get => _timeMilliseconds;
        set => SetProperty(ref _timeMilliseconds, value);
    }

    public float StrengthPercent
    {
        get => _strengthPercent;
        set => SetProperty(ref _strengthPercent, value);
    }

    [JsonIgnore]
    public int Index
    {
        get => _index;
        set => SetProperty(ref _index, value);
    }

    public event PropertyChangedEventHandler? PropertyChanged;

    private void SetProperty<T>(ref T field, T value, [System.Runtime.CompilerServices.CallerMemberName] string? propertyName = null)
    {
        if (EqualityComparer<T>.Default.Equals(field, value))
        {
            return;
        }

        field = value;
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(propertyName));
    }
}

public sealed class RightStickSequenceStepSettings : INotifyPropertyChanged
{
    private int _index;
    private float _horizontalStrengthPercent = -1f;
    private float _verticalStrengthPercent = -1f;

    public string Direction { get; set; } = "RightDown";
    public double DurationSeconds { get; set; } = 0.5;
    public float StrengthPercent { get; set; } = -1f;
    public float HorizontalStrengthPercent
    {
        get => _horizontalStrengthPercent;
        set => SetProperty(ref _horizontalStrengthPercent, value);
    }

    public float VerticalStrengthPercent
    {
        get => _verticalStrengthPercent;
        set => SetProperty(ref _verticalStrengthPercent, value);
    }

    [JsonIgnore]
    public int Index
    {
        get => _index;
        set => SetProperty(ref _index, value);
    }

    public event PropertyChangedEventHandler? PropertyChanged;

    private void SetProperty<T>(
        ref T field,
        T value,
        [System.Runtime.CompilerServices.CallerMemberName] string? propertyName = null)
    {
        if (EqualityComparer<T>.Default.Equals(field, value))
        {
            return;
        }

        field = value;
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(propertyName));
    }
}

internal static class PadBridgeAppSettingsStore
{
    public static PadBridgeAppSettings LoadOrDefault(string path)
    {
        if (!File.Exists(path))
        {
            return new PadBridgeAppSettings();
        }

        var json = File.ReadAllText(path);
        return JsonSerializer.Deserialize<PadBridgeAppSettings>(json)
            ?? throw new InvalidDataException("Application settings file is invalid.");
    }

    public static void Save(string path, PadBridgeAppSettings settings)
    {
        var directory = Path.GetDirectoryName(path)
            ?? throw new InvalidOperationException("Application settings path must include a directory.");
        Directory.CreateDirectory(directory);
        var temporaryPath = path + ".tmp";
        File.WriteAllText(temporaryPath, JsonSerializer.Serialize(settings, new JsonSerializerOptions { WriteIndented = true }));
        File.Move(temporaryPath, path, overwrite: true);
    }
}
