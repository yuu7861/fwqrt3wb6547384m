using PadBridge.Core.Mapping;

namespace PadBridge.Core.Conversion;

public sealed class SabOutputRamp
{
    private float _leftX;
    private float _leftY;
    private float _leftTrigger;
    private float _rightTrigger;

    public (float X, float Y) UpdateLeftStick(
        bool up,
        bool down,
        bool left,
        bool right,
        float dtSeconds,
        SabSettings settings)
    {
        var targetX = (right ? 1f : 0f) - (left ? 1f : 0f);
        var targetY = (up ? 1f : 0f) - (down ? 1f : 0f);
        (targetX, targetY) = StickMath.ClampToUnitCircle(targetX, targetY);
        var strength = Math.Clamp(settings.LeftStickStrengthPercent, 0f, 100f) / 100f;
        targetX *= strength;
        targetY *= strength;

        var ramp = MathF.Max(settings.RampSeconds, 0.001f);
        var maxDelta = MathF.Max(dtSeconds, 0f) / ramp;
        _leftX = StickMath.MoveTowards(_leftX, targetX, maxDelta);
        _leftY = StickMath.MoveTowards(_leftY, targetY, maxDelta);
        return StickMath.ClampToUnitCircle(_leftX, _leftY);
    }

    public SabTriggerOutput Update(
        bool leftTrigger,
        bool rightTrigger,
        float dtSeconds,
        SabSettings settings)
    {
        var ramp = MathF.Max(settings.RampSeconds, 0.001f);
        var maxDelta = MathF.Max(dtSeconds, 0f) / ramp;
        var leftTriggerTarget = leftTrigger ? settings.LeftTriggerStrengthPercent / 100f : 0f;
        var rightTriggerTarget = rightTrigger ? settings.RightTriggerStrengthPercent / 100f : 0f;
        _leftTrigger = StickMath.MoveTowards(_leftTrigger, leftTriggerTarget, maxDelta);
        _rightTrigger = StickMath.MoveTowards(_rightTrigger, rightTriggerTarget, maxDelta);

        return new SabTriggerOutput(_leftTrigger, _rightTrigger);
    }

    public void Reset()
    {
        _leftX = 0f;
        _leftY = 0f;
        _leftTrigger = 0f;
        _rightTrigger = 0f;
    }

    public static (float X, float Y) ApplyMouseRightStickStrength(float x, float y, SabSettings settings) =>
        settings.Enabled
            ? (x * Math.Clamp(settings.RightStickStrengthPercent, 0f, 100f) / 100f,
                y * Math.Clamp(settings.RightStickStrengthPercent, 0f, 100f) / 100f)
            : (x, y);
}

public readonly record struct SabTriggerOutput(float LeftTrigger, float RightTrigger);
