namespace PadBridge.Core.Mapping;

public enum ShiftMode
{
    Hold,
    Toggle,
    OneWay
}

public enum ShiftTriggerKind
{
    Keyboard,
    Mouse
}

public enum StickAxisSource
{
    X,
    Y
}

public sealed class ShiftTrigger
{
    public ShiftTriggerKind Kind { get; set; } = ShiftTriggerKind.Keyboard;
    public ShiftMode Mode { get; set; } = ShiftMode.Hold;
    public int VirtualKey { get; set; }
    public MouseButton MouseButton { get; set; } = MouseButton.Middle;
}

public sealed class LayerSwitchBinding
{
    public ShiftTriggerKind Kind { get; set; } = ShiftTriggerKind.Keyboard;
    public ShiftMode Mode { get; set; } = ShiftMode.Hold;
    public int VirtualKey { get; set; }
    public MouseButton MouseButton { get; set; } = MouseButton.Middle;
    public bool InputAssigned { get; set; }
    public int TargetLayerIndex { get; set; }
}

public sealed class GlobalStopBinding
{
    public ShiftTriggerKind Kind { get; set; } = ShiftTriggerKind.Keyboard;
    public int VirtualKey { get; set; }
    public MouseButton MouseButton { get; set; } = MouseButton.Middle;
    public bool InputAssigned { get; set; }
}

public sealed class CurvePoint
{
    public float Input { get; set; }
    public float Output { get; set; }
}

public sealed class StickSettings
{
    public float SensitivityMultiplier { get; set; } = 1.0f;
    public float DigitalDirectionStrengthPercent { get; set; } = 100f;
    public float Deadzone { get; set; }
    public float AntiDeadzone { get; set; }
    public float OuterDeadzone { get; set; } = 0.02f;
    public float ResponseCurveExponent { get; set; } = 1.0f;
    public bool InvertX { get; set; }
    public bool InvertY { get; set; }
    public bool SwapAxes { get; set; }
    public StickAxisSource XSource { get; set; } = StickAxisSource.X;
    public StickAxisSource YSource { get; set; } = StickAxisSource.Y;
    public List<CurvePoint> Curve { get; set; } = DefaultCurve();

    public static List<CurvePoint> DefaultCurve() =>
    [
        new CurvePoint { Input = 0f, Output = 0f },
        new CurvePoint { Input = 0.25f, Output = 0.25f },
        new CurvePoint { Input = 0.5f, Output = 0.5f },
        new CurvePoint { Input = 0.75f, Output = 0.75f },
        new CurvePoint { Input = 1f, Output = 1f }
    ];
}

public sealed class MappingLayer
{
    public string Name { get; set; } = "Layer";
    public string ColorHex { get; set; } = "#3B82F6";
    public bool Enabled { get; set; } = true;
    [System.Text.Json.Serialization.JsonPropertyName("Trigger")]
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public ShiftTrigger? LegacyTrigger { get; set; }
    public List<LayerSwitchBinding> SwitchBindings { get; set; } = new();
    public bool MouseToRightStick { get; set; }
    public Dictionary<int, GamepadTarget> KeyboardBindings { get; set; } = new();
    public Dictionary<int, List<GamepadTarget>> AdditionalKeyboardBindings { get; set; } = new();
    public Dictionary<int, int> KeyboardOutputBindings { get; set; } = new();
    public Dictionary<MouseButton, GamepadTarget> MouseBindings { get; set; } = new();
    public Dictionary<MouseButton, List<GamepadTarget>> AdditionalMouseBindings { get; set; } = new();
    public List<MacroBinding> MacroBindings { get; set; } = new();
    public StickSettings LeftStick { get; set; } = new();
    public StickSettings RightStick { get; set; } = new();
}
