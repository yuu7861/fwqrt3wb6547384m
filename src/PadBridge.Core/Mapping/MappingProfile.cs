using System.Text.Json;
using System.Text.Json.Serialization;

namespace PadBridge.Core.Mapping;

public sealed class MappingProfile
{
    public string Name { get; set; } = "Default";

    /// <summary>プロファイル形式のバージョン。古い設定ファイルの自動マイグレーションに使う。</summary>
    public const int CurrentVersion = 19;

    public int Version { get; set; }

    /// <summary>
    /// マウス感度の倍率（1.0 が基準）。0.5 で半分、2.0 で倍の速さ。実用範囲は 0.25〜4.0 程度。
    /// 内部で 0.05〜20 にクランプされる。
    /// </summary>
    public float MouseSensitivity { get; set; } = 1.0f;

    /// <summary>
    /// スティックの応答カーブ。1=線形（マウス移動量に比例、推奨）。
    /// 1 より大きいと速く動かすほど回転量が増える（マウス加速と同じ効果）ので、上げすぎに注意。
    /// </summary>
    public float ResponseCurveExponent { get; set; } = 1.0f;

    /// <summary>ゲーム側デッドゾーンを打ち消す最小出力（0〜0.4 程度）。</summary>
    public float AntiDeadzone { get; set; } = 0.18f;

    /// <summary>外周でクリップする割合。</summary>
    public float OuterDeadzone { get; set; } = 0.02f;

    /// <summary>エイムアシストの最小出力。設定デッドゾーンを超えるための床。</summary>
    public float AimAssistMinimumStick { get; set; } = 0.006f;

    /// <summary>エイムアシスト出力に掛ける調整倍率。</summary>
    public float AimAssistStrength { get; set; } = 1.0f;

    /// <summary>マウス停止後に右スティックが中立へ戻る時定数（秒）。0 に近いほど即時。</summary>
    public float MouseSmoothingSeconds { get; set; } = 0.018f;

    /// <summary>WASD が目標方向へ到達する時間（秒）。瞬時 0/1 を避ける。</summary>
    public float WasdRampSeconds { get; set; } = 0.035f;

    public int PollRateHz { get; set; } = 1000;

    public int ToggleVirtualKey { get; set; } = 0x77; // F8

    public Dictionary<int, GamepadTarget> KeyboardBindings { get; set; } = DefaultKeyboardBindings();

    public Dictionary<int, List<GamepadTarget>> AdditionalKeyboardBindings { get; set; } = new();

    public Dictionary<int, int> KeyboardOutputBindings { get; set; } = new();

    public Dictionary<MouseButton, GamepadTarget> MouseBindings { get; set; } = DefaultMouseBindings();

    public Dictionary<MouseButton, List<GamepadTarget>> AdditionalMouseBindings { get; set; } = new();

    public List<MacroBinding> MacroBindings { get; set; } = new();

    public List<MappingLayer> Layers { get; set; } = new();
    public List<LayerSwitchBinding> BaseLayerSwitchBindings { get; set; } = new();
    public GlobalStopBinding GlobalStopBinding { get; set; } = new();
    public string BaseLayerColorHex { get; set; } = "#0EA5E9";
    public StickSettings RightStick { get; set; } = new();
    public bool MouseToRightStick { get; set; } = true;
    public SabSettings Sab { get; set; } = new();

    public static MappingProfile CreateDefault() => new() { Version = CurrentVersion };

    public static Dictionary<int, GamepadTarget> DefaultKeyboardBindings() => new()
    {
        [0x57] = GamepadTarget.LeftStickUp,    // W
        [0x41] = GamepadTarget.LeftStickLeft,  // A
        [0x53] = GamepadTarget.LeftStickDown,  // S
        [0x44] = GamepadTarget.LeftStickRight, // D
        [0x20] = GamepadTarget.ButtonA,        // Space
        [0x43] = GamepadTarget.ButtonB,        // C
        [0x52] = GamepadTarget.ButtonX,        // R
        [0x46] = GamepadTarget.ButtonY,        // F
        [0x10] = GamepadTarget.LeftShoulder,   // Shift
        [0x11] = GamepadTarget.LeftThumb,      // Ctrl
        [0x51] = GamepadTarget.LeftShoulder,   // Q
        [0x45] = GamepadTarget.RightShoulder,  // E
        [0x09] = GamepadTarget.Back,           // Tab
        [0x0D] = GamepadTarget.Start,          // Enter
        [0x26] = GamepadTarget.DpadUp,
        [0x28] = GamepadTarget.DpadDown,
        [0x25] = GamepadTarget.DpadLeft,
        [0x27] = GamepadTarget.DpadRight
    };

    public static Dictionary<MouseButton, GamepadTarget> DefaultMouseBindings() => new()
    {
        [MouseButton.Left] = GamepadTarget.RightTrigger,
        [MouseButton.Right] = GamepadTarget.LeftTrigger,
        [MouseButton.Middle] = GamepadTarget.RightThumb
    };

    public static MappingProfile LoadOrCreate(string path)
    {
        if (!File.Exists(path))
        {
            var created = CreateDefault();
            created.Save(path);
            return created;
        }

        var json = File.ReadAllText(path);
        var profile = JsonSerializer.Deserialize(json, MappingJsonContext.Default.MappingProfile) ?? CreateDefault();
        profile.MigrateLegacyLayerSwitchBindings();

        if (profile.Version < CurrentVersion)
        {
            // v4: マウス差分の取得バグ修正に伴い感度のスケールを再定義した。旧値は引き継がず 1.0 に戻す。
            if (profile.Version < 4)
            {
                profile.MouseSensitivity = new MappingProfile().MouseSensitivity;
            }

            // v5: 旧既定値 1.4 は加速感を生むため 1.0 へ。ユーザーが明示的に変えた値は触らない。
            if (MathF.Abs(profile.ResponseCurveExponent - 1.4f) < 0.001f)
            {
                profile.ResponseCurveExponent = 1.0f;
            }

            // v7: layer bindings are now independently activated. Preserve the
            // prior always-on mouse-to-stick behavior for profiles created earlier.
            if (profile.Version < 7)
            {
                profile.MouseToRightStick = true;
                foreach (var layer in profile.Layers)
                {
                    layer.MouseToRightStick = true;
                }
            }

            if (profile.Version < 17 && MathF.Abs(profile.AimAssistMinimumStick - 0.10f) < 0.0001f)
            {
                profile.AimAssistMinimumStick = 0.06f;
            }

            if (profile.Version < 18 && MathF.Abs(profile.AimAssistMinimumStick - 0.06f) < 0.0001f)
            {
                profile.AimAssistMinimumStick = 0.006f;
            }

            profile.Version = CurrentVersion;
            profile.Save(path);
        }

        profile.Normalize();

        return profile;
    }

    public void Normalize()
    {
        Layers ??= new();
        BaseLayerSwitchBindings ??= new();
        GlobalStopBinding ??= new();
        MigrateLegacyLayerSwitchBindings();
        Version = CurrentVersion;
        if (Layers.Count > 8)
        {
            Layers = Layers.Take(8).ToList();
        }

        KeyboardBindings ??= DefaultKeyboardBindings();
        AdditionalKeyboardBindings = NormalizeAdditionalKeyboardBindings(KeyboardBindings, AdditionalKeyboardBindings);
        KeyboardOutputBindings ??= new();
        KeyboardOutputBindings = KeyboardOutputBindings
            .Where(pair => pair.Key is >= 1 and <= 255 && pair.Value is >= 1 and <= 255)
            .ToDictionary(pair => pair.Key, pair => pair.Value);
        MouseBindings ??= DefaultMouseBindings();
        AdditionalMouseBindings = NormalizeAdditionalMouseBindings(MouseBindings, AdditionalMouseBindings);
        MacroBindings ??= new();
        var macroIds = new HashSet<string>(StringComparer.Ordinal);
        NormalizeMacroBindings(MacroBindings, macroIds);
        if (string.IsNullOrWhiteSpace(BaseLayerColorHex))
        {
            BaseLayerColorHex = "#0EA5E9";
        }

        RightStick ??= new StickSettings();
        RightStick.Curve ??= StickSettings.DefaultCurve();
        RightStick.DigitalDirectionStrengthPercent = Math.Clamp(RightStick.DigitalDirectionStrengthPercent, 0f, 100f);
        if (!float.IsFinite(AimAssistMinimumStick))
        {
            AimAssistMinimumStick = 0.006f;
        }
        AimAssistMinimumStick = Math.Clamp(AimAssistMinimumStick, 0f, 1f);
        if (!float.IsFinite(AimAssistStrength))
        {
            AimAssistStrength = 1.0f;
        }
        AimAssistStrength = Math.Clamp(AimAssistStrength, 0f, 2f);
        Sab ??= new SabSettings();
        Sab.LeftStickStrengthPercent = Math.Clamp(Sab.LeftStickStrengthPercent, 0f, 100f);
        Sab.RightStickStrengthPercent = Math.Clamp(Sab.RightStickStrengthPercent, 0f, 100f);
        Sab.LeftTriggerStrengthPercent = Math.Clamp(Sab.LeftTriggerStrengthPercent, 0f, 100f);
        Sab.RightTriggerStrengthPercent = Math.Clamp(Sab.RightTriggerStrengthPercent, 0f, 100f);
        Sab.RampSeconds = Math.Clamp(Sab.RampSeconds, 0f, 1f);
        NormalizeSwitchBindings(BaseLayerSwitchBindings);
        foreach (var layer in Layers)
        {
            if (string.IsNullOrWhiteSpace(layer.ColorHex))
            {
                layer.ColorHex = "#3B82F6";
            }

            layer.KeyboardBindings ??= new();
            layer.AdditionalKeyboardBindings = NormalizeAdditionalKeyboardBindings(
                layer.KeyboardBindings,
                layer.AdditionalKeyboardBindings);
            layer.KeyboardOutputBindings ??= new();
            layer.KeyboardOutputBindings = layer.KeyboardOutputBindings
                .Where(pair => pair.Key is >= 1 and <= 255 && pair.Value is >= 1 and <= 255)
                .ToDictionary(pair => pair.Key, pair => pair.Value);
            layer.MouseBindings ??= new();
            layer.AdditionalMouseBindings = NormalizeAdditionalMouseBindings(
                layer.MouseBindings,
                layer.AdditionalMouseBindings);
            layer.MacroBindings ??= new();
            NormalizeMacroBindings(layer.MacroBindings, macroIds);
            layer.LeftStick ??= new();
            layer.RightStick ??= new();
            layer.RightStick.Curve ??= StickSettings.DefaultCurve();
            layer.RightStick.DigitalDirectionStrengthPercent = Math.Clamp(
                layer.RightStick.DigitalDirectionStrengthPercent, 0f, 100f);
            layer.LeftStick.Curve ??= StickSettings.DefaultCurve();
            layer.SwitchBindings ??= new();
            NormalizeSwitchBindings(layer.SwitchBindings);
            layer.RightStick.ResponseCurveExponent = Math.Clamp(layer.RightStick.ResponseCurveExponent, 0.1f, 5f);
            layer.LeftStick.ResponseCurveExponent = Math.Clamp(layer.LeftStick.ResponseCurveExponent, 0.1f, 5f);
        }
    }

    private static Dictionary<int, List<GamepadTarget>> NormalizeAdditionalKeyboardBindings(
        IReadOnlyDictionary<int, GamepadTarget> primaryBindings,
        Dictionary<int, List<GamepadTarget>>? bindings) =>
        (bindings ?? new())
            .Where(pair => pair.Key is >= 1 and <= 255 && pair.Value is not null)
            .Select(pair => new
            {
                pair.Key,
                Targets = pair.Value
                    .Where(target => Enum.IsDefined(target) && target != GamepadTarget.None &&
                        (!primaryBindings.TryGetValue(pair.Key, out var primaryTarget) || primaryTarget != target))
                    .Distinct()
                    .ToList()
            })
            .Where(pair => pair.Targets.Count > 0)
            .ToDictionary(pair => pair.Key, pair => pair.Targets);

    private static Dictionary<MouseButton, List<GamepadTarget>> NormalizeAdditionalMouseBindings(
        IReadOnlyDictionary<MouseButton, GamepadTarget> primaryBindings,
        Dictionary<MouseButton, List<GamepadTarget>>? bindings) =>
        (bindings ?? new())
            .Where(pair => Enum.IsDefined(pair.Key) && pair.Value is not null)
            .Select(pair => new
            {
                pair.Key,
                Targets = pair.Value
                    .Where(target => Enum.IsDefined(target) && target != GamepadTarget.None &&
                        (!primaryBindings.TryGetValue(pair.Key, out var primaryTarget) || primaryTarget != target))
                    .Distinct()
                    .ToList()
            })
            .Where(pair => pair.Targets.Count > 0)
            .ToDictionary(pair => pair.Key, pair => pair.Targets);

    private static void NormalizeMacroBindings(List<MacroBinding> bindings, HashSet<string> ids)
    {
        foreach (var binding in bindings)
        {
            if (string.IsNullOrWhiteSpace(binding.Id) || !ids.Add(binding.Id))
            {
                binding.Id = Guid.NewGuid().ToString("N");
                ids.Add(binding.Id);
            }
            ids.Add(binding.Id);
            binding.Name = string.IsNullOrWhiteSpace(binding.Name) ? "Macro" : binding.Name.Trim();
            binding.RepeatIntervalMs = Math.Clamp(binding.RepeatIntervalMs, 10, 60000);
            binding.PressDurationMs = Math.Clamp(binding.PressDurationMs, 1, binding.RepeatIntervalMs);
            binding.RandomDelayMaxMs = Math.Clamp(binding.RandomDelayMaxMs, 0, 1000);
            binding.Steps ??= new();
            binding.Steps = binding.Steps.Take(512).ToList();
            foreach (var step in binding.Steps)
            {
                step.DurationMs = Math.Clamp(step.DurationMs, 1, 60000);
            }
        }
    }

    private void NormalizeSwitchBindings(List<LayerSwitchBinding> bindings)
    {
        foreach (var binding in bindings)
        {
            binding.TargetLayerIndex = Math.Clamp(binding.TargetLayerIndex, 0, Layers.Count);
        }
    }

    private void MigrateLegacyLayerSwitchBindings()
    {
        Layers ??= new();
        BaseLayerSwitchBindings ??= new();
        if (Version >= 8)
        {
            return;
        }

        for (var index = 0; index < Math.Min(8, Layers.Count); index++)
        {
            if (Layers[index].LegacyTrigger is not { } trigger)
            {
                continue;
            }

            BaseLayerSwitchBindings.Add(new LayerSwitchBinding
            {
                Kind = trigger.Kind,
                Mode = trigger.Mode,
                VirtualKey = trigger.VirtualKey,
                MouseButton = trigger.MouseButton,
                InputAssigned = trigger.Kind == ShiftTriggerKind.Mouse || trigger.VirtualKey != 0,
                TargetLayerIndex = index + 1
            });
            Layers[index].LegacyTrigger = null;
        }
    }

    public void Save(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var json = JsonSerializer.Serialize(this, MappingJsonContext.Default.MappingProfile);
        File.WriteAllText(path, json);
    }
}

public enum MouseButton
{
    Left,
    Right,
    Middle,
    X1,
    X2
}

[JsonSourceGenerationOptions(WriteIndented = true, UseStringEnumConverter = true)]
[JsonSerializable(typeof(MappingProfile))]
[JsonSerializable(typeof(MappingLayer))]
[JsonSerializable(typeof(ShiftTrigger))]
[JsonSerializable(typeof(LayerSwitchBinding))]
[JsonSerializable(typeof(GlobalStopBinding))]
[JsonSerializable(typeof(MacroBinding))]
[JsonSerializable(typeof(MacroStep))]
[JsonSerializable(typeof(StickSettings))]
[JsonSerializable(typeof(CurvePoint))]
[JsonSerializable(typeof(ProfilePreset))]
[JsonSerializable(typeof(ProfilePresetCatalog))]
public partial class MappingJsonContext : JsonSerializerContext;
