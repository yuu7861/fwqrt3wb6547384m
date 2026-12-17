using PadBridge.Core.Mapping;

namespace PadBridge.Core.Input;

public sealed class InputSnapshot
{
    private readonly object _sync = new();
    private readonly HashSet<int> _keys = [];
    private readonly HashSet<MouseButton> _mouseButtons = [];
    private readonly Dictionary<int, HashSet<GamepadTarget>> _layerSwitchTargets = [];
    private float _mouseDx;
    private float _mouseDy;
    private float _aimDx;
    private float _aimDy;
    private float _sequenceRightStickX;
    private float _sequenceRightStickY;
    private float _sequenceMouseRightStickVerticalDeadzonePercent;
    private float _mouseRightStickRtReductionPercent;
    private float _mouseRightStickRtVerticalDeadzonePercent;
    private float _jitterRightStickX;
    private float _jitterRightStickY;
    private float _jitterMouseDx;
    private float _jitterMouseDy;
    private bool _unmatchedPresetRightStickControlActive;
    private float _unmatchedPresetRightStickDownPercent;
    private bool _unmatchedPresetRightStickRandomizeDownPercent;
    private bool _unmatchedPresetRightStickDecayDownPercent;
    private float _unmatchedPresetRightStickDecayRatePercentPerSecond;
    private float _unmatchedPresetRightStickVerticalDeadzonePercent;
    private float _unmatchedPresetRightStickVerticalReductionPercent;
    private bool _aimMovementEnabled;
    private bool _aimTrigger;
    private int _activeLayerIndex = -1;

    public void SetKey(int vk, bool down)
    {
        lock (_sync)
        {
            if (down) _keys.Add(vk);
            else _keys.Remove(vk);
        }

    }

    public void SetMouseButton(MouseButton button, bool down)
    {
        lock (_sync)
        {
            if (down) _mouseButtons.Add(button);
            else _mouseButtons.Remove(button);
        }
    }

    public void SetLayerSwitchTargets(int virtualKey, IReadOnlyCollection<GamepadTarget>? targets)
    {
        lock (_sync)
        {
            if (targets is { Count: > 0 })
            {
                _layerSwitchTargets[virtualKey] = targets.ToHashSet();
            }
            else
            {
                _layerSwitchTargets.Remove(virtualKey);
            }
        }
    }

    public int ActiveLayerIndex => Volatile.Read(ref _activeLayerIndex);

    public void SetActiveLayerIndex(int layerIndex) =>
        Volatile.Write(ref _activeLayerIndex, layerIndex);

    public void AddMouseDelta(int dx, int dy)
    {
        lock (_sync)
        {
            _mouseDx += dx;
            _mouseDy += dy;
        }
    }

    public void SetAimMovementEnabled(bool enabled)
    {
        lock (_sync)
        {
            _aimMovementEnabled = enabled;
            _aimDx = 0f;
            _aimDy = 0f;
        }
    }

    public void SetAimTrigger(bool down)
    {
        lock (_sync)
        {
            _aimTrigger = down;
        }
    }

    public void AddAimMovement(int dx, int dy)
    {
        lock (_sync)
        {
            if (_aimMovementEnabled)
            {
                _aimDx += dx;
                _aimDy += dy;
            }
        }
    }

    public void SetRightStickSequence(float x, float y)
    {
        lock (_sync)
        {
            _sequenceRightStickX = Math.Clamp(x, -1f, 1f);
            _sequenceRightStickY = Math.Clamp(y, -1f, 1f);
        }
    }

    public void SetSequenceMouseRightStickVerticalDeadzone(float percent)
    {
        lock (_sync)
        {
            _sequenceMouseRightStickVerticalDeadzonePercent = Math.Clamp(percent, 0f, 99f);
        }
    }

    public void SetMouseRightStickRtReduction(float percent)
    {
        lock (_sync)
        {
            _mouseRightStickRtReductionPercent = Math.Clamp(percent, 0f, 100f);
        }
    }

    public void SetMouseRightStickRtVerticalDeadzone(float percent)
    {
        lock (_sync)
        {
            _mouseRightStickRtVerticalDeadzonePercent = Math.Clamp(percent, 0f, 99f);
        }
    }

    public void SetUnmatchedPresetRightStickControl(
        bool active,
        float downPercent,
        bool randomizeDownPercent,
        bool decayDownPercent,
        float decayRatePercentPerSecond,
        float verticalDeadzonePercent,
        float verticalReductionPercent)
    {
        lock (_sync)
        {
            _unmatchedPresetRightStickControlActive = active;
            _unmatchedPresetRightStickDownPercent = Math.Clamp(downPercent, 0f, 100f);
            _unmatchedPresetRightStickRandomizeDownPercent = randomizeDownPercent;
            _unmatchedPresetRightStickDecayDownPercent = decayDownPercent;
            _unmatchedPresetRightStickDecayRatePercentPerSecond =
                Math.Clamp(decayRatePercentPerSecond, 0.01f, 10f);
            _unmatchedPresetRightStickVerticalDeadzonePercent = Math.Clamp(verticalDeadzonePercent, 0f, 99f);
            _unmatchedPresetRightStickVerticalReductionPercent = Math.Clamp(verticalReductionPercent, 0f, 100f);
        }
    }

    public void SetRightStickJitter(float x, float y)
    {
        lock (_sync)
        {
            _jitterRightStickX = Math.Clamp(x, -1f, 1f);
            _jitterRightStickY = Math.Clamp(y, -1f, 1f);
        }
    }

    public void AddRightStickJitterMouseDelta(float dx, float dy)
    {
        if (!float.IsFinite(dx) || !float.IsFinite(dy))
        {
            return;
        }

        lock (_sync)
        {
            _jitterMouseDx += dx;
            _jitterMouseDy += dy;
        }
    }

    public void ClearRightStickJitterMouseDelta()
    {
        lock (_sync)
        {
            _jitterMouseDx = 0f;
            _jitterMouseDy = 0f;
        }
    }

    public void ClearMouseDelta()
    {
        lock (_sync)
        {
            _mouseDx = 0f;
            _mouseDy = 0f;
            _aimDx = 0f;
            _aimDy = 0f;
        }
    }

    public void ClearPressedInputs()
    {
        lock (_sync)
        {
            _keys.Clear();
            _mouseButtons.Clear();
            _layerSwitchTargets.Clear();
            _aimTrigger = false;
            _jitterRightStickX = 0f;
            _jitterRightStickY = 0f;
            _jitterMouseDx = 0f;
            _jitterMouseDy = 0f;
            _unmatchedPresetRightStickControlActive = false;
            _mouseDx = 0f;
            _mouseDy = 0f;
            _aimDx = 0f;
            _aimDy = 0f;
        }
    }

    public Frame ConsumeFrame()
    {
        lock (_sync)
        {
            var keys = _keys.ToHashSet();
            var mouse = _mouseButtons.ToHashSet();
            var layerSwitchTargets = _layerSwitchTargets.Values
                .SelectMany(targets => targets)
                .ToHashSet();
            var dx = _mouseDx;
            var dy = _mouseDy;
            dx += _jitterMouseDx;
            dy += _jitterMouseDy;
            var aimDx = _aimDx;
            var aimDy = _aimDy;
            _mouseDx = 0f;
            _mouseDy = 0f;
            _jitterMouseDx = 0f;
            _jitterMouseDy = 0f;
            _aimDx = 0f;
            _aimDy = 0f;
            return new Frame(
                keys, mouse, layerSwitchTargets, dx, dy, aimDx, aimDy,
                _sequenceRightStickX, _sequenceRightStickY,
                _sequenceMouseRightStickVerticalDeadzonePercent,
                _mouseRightStickRtReductionPercent,
                _mouseRightStickRtVerticalDeadzonePercent,
                _jitterRightStickX, _jitterRightStickY,
                _aimMovementEnabled, _aimTrigger, _activeLayerIndex,
                _unmatchedPresetRightStickControlActive,
                _unmatchedPresetRightStickDownPercent,
                _unmatchedPresetRightStickRandomizeDownPercent,
                _unmatchedPresetRightStickDecayDownPercent,
                _unmatchedPresetRightStickDecayRatePercentPerSecond,
                _unmatchedPresetRightStickVerticalDeadzonePercent,
                _unmatchedPresetRightStickVerticalReductionPercent);
        }
    }

    public void Reset()
    {
        lock (_sync)
        {
            _keys.Clear();
            _mouseButtons.Clear();
            _layerSwitchTargets.Clear();
            _aimTrigger = false;
            _mouseDx = 0f;
            _mouseDy = 0f;
            _aimDx = 0f;
            _aimDy = 0f;
            _sequenceRightStickX = 0f;
            _sequenceRightStickY = 0f;
            _sequenceMouseRightStickVerticalDeadzonePercent = 0f;
            _mouseRightStickRtReductionPercent = 0f;
            _mouseRightStickRtVerticalDeadzonePercent = 0f;
            _jitterRightStickX = 0f;
            _jitterRightStickY = 0f;
            _jitterMouseDx = 0f;
            _jitterMouseDy = 0f;
            _unmatchedPresetRightStickControlActive = false;
            _unmatchedPresetRightStickDownPercent = 0f;
            _unmatchedPresetRightStickRandomizeDownPercent = false;
            _unmatchedPresetRightStickDecayDownPercent = false;
            _unmatchedPresetRightStickDecayRatePercentPerSecond = 0.2f;
            _unmatchedPresetRightStickVerticalDeadzonePercent = 0f;
            _unmatchedPresetRightStickVerticalReductionPercent = 0f;
            _activeLayerIndex = -1;
        }
    }

    public readonly record struct Frame(
        HashSet<int> Keys,
        HashSet<MouseButton> MouseButtons,
        HashSet<GamepadTarget> LayerSwitchTargets,
        float MouseDx,
        float MouseDy,
        float AimDx,
        float AimDy,
        float SequenceRightStickX,
        float SequenceRightStickY,
        float SequenceMouseRightStickVerticalDeadzonePercent,
        float MouseRightStickRtReductionPercent,
        float MouseRightStickRtVerticalDeadzonePercent,
        float JitterRightStickX,
        float JitterRightStickY,
        bool AimMovementEnabled,
        bool AimTrigger,
        int ActiveLayerIndex,
        bool UnmatchedPresetRightStickControlActive,
        float UnmatchedPresetRightStickDownPercent,
        bool UnmatchedPresetRightStickRandomizeDownPercent,
        bool UnmatchedPresetRightStickDecayDownPercent,
        float UnmatchedPresetRightStickDecayRatePercentPerSecond,
        float UnmatchedPresetRightStickVerticalDeadzonePercent,
        float UnmatchedPresetRightStickVerticalReductionPercent);
}
