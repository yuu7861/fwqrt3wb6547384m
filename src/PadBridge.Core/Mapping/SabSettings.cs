namespace PadBridge.Core.Mapping;

public sealed class SabSettings
{
    public bool Enabled { get; set; }
    public float LeftStickStrengthPercent { get; set; } = 100f;
    public float RightStickStrengthPercent { get; set; } = 100f;
    public float LeftTriggerStrengthPercent { get; set; } = 100f;
    public float RightTriggerStrengthPercent { get; set; } = 100f;
    public float RampSeconds { get; set; } = 0.035f;
}
