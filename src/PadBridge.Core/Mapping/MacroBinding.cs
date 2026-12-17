namespace PadBridge.Core.Mapping;

public enum MacroStepKind
{
    Press,
    Release,
    Delay
}

public sealed class MacroBinding
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Name { get; set; } = "Macro";
    public ShiftTriggerKind TriggerKind { get; set; } = ShiftTriggerKind.Keyboard;
    public ShiftMode Mode { get; set; } = ShiftMode.Hold;
    public int VirtualKey { get; set; }
    public MouseButton MouseButton { get; set; } = MouseButton.Middle;
    public bool InputAssigned { get; set; }
    public bool IsSequence { get; set; }
    public GamepadTarget RepeatTarget { get; set; } = GamepadTarget.ButtonA;
    public int RepeatIntervalMs { get; set; } = 50;
    public int PressDurationMs { get; set; } = 20;
    public bool RandomDelayEnabled { get; set; }
    public int RandomDelayMaxMs { get; set; } = 10;
    public List<MacroStep> Steps { get; set; } = new();
}

public sealed class MacroStep
{
    public MacroStepKind Kind { get; set; }
    public GamepadTarget Target { get; set; } = GamepadTarget.ButtonA;
    public int DurationMs { get; set; } = 100;
}
