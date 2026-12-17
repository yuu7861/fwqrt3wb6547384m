using System.Diagnostics;
using PadBridge.Core.Conversion;
using PadBridge.Core.Input;
using PadBridge.Core.Mapping;
using PadBridge.Core.Native;
using PadBridge.Core.VirtualPad;

namespace PadBridge.Core.Engine;

public sealed class ConverterEngine : IDisposable
{
    private readonly InputSnapshot _snapshot;
    private readonly Func<DriverInputDiagnostics> _pollInput;
    private readonly IVirtualGamepad _pad;
    private readonly TrigBridge _triggerBridge = TrigBridge.Shared;
    private readonly AimBridge _aimBridge = new();
    private readonly MouseToStickConverter _mouse = new();
    private readonly MouseToStickConverter _aimMouse = new();
    private readonly WasdToStickConverter _wasd = new();
    private readonly SabOutputRamp _sabOutput = new();
    private readonly Stopwatch _clock = new();
    private readonly Dictionary<string, MacroRuntimeState> _macroStates = new(StringComparer.Ordinal);
    private MappingProfile _profile;
    private CancellationTokenSource? _cts;
    private Task? _loop;
    private GamepadState _lastState;
    private TrigBridgeStatus _lastTriggerBridgeStatus;
    private bool _unmatchedPresetControlWasActive;
    private bool _unmatchedPresetDownDecayWasEnabled;
    private float _unmatchedPresetDownDecayStartPercent;
    private float _unmatchedPresetDownDecayElapsedSeconds;

    // ---- デバッグログ（調査が終わったら false に戻す） ----
    private const bool EnableDebugLog = true;
    private const int MaxLogLines = 10_000;
    private const float MaxAimErrorDegrees = 20f;
    private StreamWriter? _log;
    private int _logLines;

    public ConverterEngine(InputSnapshot snapshot, IVirtualGamepad pad, MappingProfile profile, Func<DriverInputDiagnostics>? pollInput = null)
    {
        _snapshot = snapshot;
        _pad = pad;
        _profile = profile;
        _pollInput = pollInput ?? (() => default);
    }

    public bool IsRunning { get; private set; }
    public double ActualHz { get; private set; }
    public GamepadState LastState => _lastState;
    public event Action<GamepadState, double, TrigBridgeStatus>? Preview;
    public event Action<GamepadTarget, bool>? MappedButtonChanged;

    public MappingProfile Profile
    {
        get => _profile;
        set => _profile = value;
    }

    public void Start()
    {
        if (IsRunning)
        {
            return;
        }

        if (!_pad.IsConnected)
        {
            _pad.Connect();
        }

        _mouse.Reset();
        _aimMouse.Reset();
        _wasd.Reset();
        _sabOutput.Reset();
        _macroStates.Clear();
        _triggerBridge.SetHeld(false);
        if (EnableDebugLog)
        {
            var logDirectory = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                "PadBridge",
                "logs");
            Directory.CreateDirectory(logDirectory);
            var path = Path.Combine(
                logDirectory,
                $"padbridge-diagnostics-{DateTime.Now:yyyyMMdd-HHmmss-fff}.csv");
            _log = new StreamWriter(path, false) { AutoFlush = true };
            _log.WriteLine("ms,dt_ms,driver_packets,driver_get_packets_ok,driver_connected,driver_total,driver_dropped,driver_auto_passthrough,driver_callback_total,dx,dy,aim_dx,aim_dy,mouse_rx,mouse_ry,assist_active,assist_trigger_active,assist_strength,assist_weight,assist_yaw_deg,assist_pitch_deg,assist_pre_rx,assist_pre_ry,assist_rx,assist_ry,rightX_final,rightY_final,rightX_xusb,rightY_xusb,rt_mapped_input,rt_shared_override,rt_output");
            _logLines = 0;
        }

        _cts = new CancellationTokenSource();
        IsRunning = true;
        NativeMethods.timeBeginPeriod(1);
        _loop = Task.Factory.StartNew(() => Run(_cts.Token), _cts.Token, TaskCreationOptions.LongRunning, TaskScheduler.Default);
    }

    public void Stop()
    {
        IsRunning = false;
        _cts?.Cancel();
        try
        {
            _loop?.Wait(500);
        }
        catch (AggregateException)
        {
            // cancelled
        }

        NativeMethods.timeEndPeriod(1);
        _log?.Dispose();
        _log = null;
        _mouse.Reset();
        _aimMouse.Reset();
        _wasd.Reset();
        _sabOutput.Reset();
        _macroStates.Clear();
        _snapshot.Reset();
        _triggerBridge.SetHeld(false);
        if (_pad.IsConnected)
        {
            _pad.Apply(default);
        }
    }

    public void Dispose()
    {
        Stop();
        _aimBridge.Dispose();
        _pad.Dispose();
        _cts?.Dispose();
    }

    private void Run(CancellationToken token)
    {
        var interval = Stopwatch.Frequency / Math.Max(1, _profile.PollRateHz);
        _clock.Restart();
        var next = _clock.ElapsedTicks;
        var lastTick = next;
        var lastPreview = 0L;
        var ticks = 0;
        var hzWindowStart = _clock.ElapsedTicks;

        while (!token.IsCancellationRequested)
        {
            var now = _clock.ElapsedTicks;
            if (now < next)
            {
                var remainingMs = (next - now) * 1000.0 / Stopwatch.Frequency;
                if (remainingMs > 0.4)
                {
                    Thread.Sleep(0);
                }
                else
                {
                    Thread.SpinWait(8);
                }

                continue;
            }

            // 公称値ではなく実経過時間を使う。遅延したティックで溜まった移動量を 1ms 相当で割ると速度が跳ねる。
            var dt = (now - lastTick) / (double)Stopwatch.Frequency;
            lastTick = now;
            next += interval;
            if (now - next > interval * 4)
            {
                next = now;
            }

            Tick((float)dt);
            ticks++;

            if (now - lastPreview > Stopwatch.Frequency / 30)
            {
                lastPreview = now;
                Preview?.Invoke(_lastState, ActualHz, _lastTriggerBridgeStatus);
            }

            if (now - hzWindowStart >= Stopwatch.Frequency)
            {
                ActualHz = ticks / ((now - hzWindowStart) / (double)Stopwatch.Frequency);
                ticks = 0;
                hzWindowStart = now;
            }
        }
    }

    private void Tick(float dt)
    {
        var aimSample = _aimBridge.Read();
        var profile = _profile;
        var driverInput = _pollInput();
        var frame = _snapshot.ConsumeFrame();
        ClearLayerSwitchInputs(frame);
        var layer = ResolveLayer(frame);
        var keyboardBindings = layer?.KeyboardBindings ?? profile.KeyboardBindings;
        var additionalKeyboardBindings = layer?.AdditionalKeyboardBindings ?? profile.AdditionalKeyboardBindings;
        var mouseBindings = layer?.MouseBindings ?? profile.MouseBindings;
        var macroTargets = UpdateMacros(layer?.MacroBindings ?? profile.MacroBindings, frame, dt * 1000f);
        macroTargets.UnionWith(frame.LayerSwitchTargets);
        var nonBindingRightTriggerDown = macroTargets.Contains(GamepadTarget.RightTrigger);
        foreach (var key in frame.Keys)
        {
            if (additionalKeyboardBindings.TryGetValue(key, out var additionalTargets))
            {
                macroTargets.UnionWith(additionalTargets);
            }
        }
        var additionalMouseBindings = layer?.AdditionalMouseBindings ?? profile.AdditionalMouseBindings;
        foreach (var button in frame.MouseButtons)
        {
            if (additionalMouseBindings.TryGetValue(button, out var additionalTargets))
            {
                macroTargets.UnionWith(additionalTargets);
            }
        }

        var leftUp = IsBound(frame, GamepadTarget.LeftStickUp, keyboardBindings, mouseBindings, macroTargets);
        var leftDown = IsBound(frame, GamepadTarget.LeftStickDown, keyboardBindings, mouseBindings, macroTargets);
        var leftLeft = IsBound(frame, GamepadTarget.LeftStickLeft, keyboardBindings, mouseBindings, macroTargets);
        var leftRight = IsBound(frame, GamepadTarget.LeftStickRight, keyboardBindings, mouseBindings, macroTargets);
        var rightUp = IsBound(frame, GamepadTarget.RightStickUp, keyboardBindings, mouseBindings, macroTargets);
        var rightDown = IsBound(frame, GamepadTarget.RightStickDown, keyboardBindings, mouseBindings, macroTargets);
        var rightLeft = IsBound(frame, GamepadTarget.RightStickLeft, keyboardBindings, mouseBindings, macroTargets);
        var rightRight = IsBound(frame, GamepadTarget.RightStickRight, keyboardBindings, mouseBindings, macroTargets);
        var leftTriggerDown = IsBound(frame, GamepadTarget.LeftTrigger, keyboardBindings, mouseBindings, macroTargets);
        var keyboardRtDown = IsBoundToKeyboard(frame, GamepadTarget.RightTrigger, keyboardBindings, additionalKeyboardBindings);
        var mouseRtDown = IsBoundToMouse(frame, GamepadTarget.RightTrigger, mouseBindings, additionalMouseBindings);
        var independentRightTriggerDown = frame.AimTrigger || nonBindingRightTriggerDown || keyboardRtDown;
        var mappedRtInput = mouseRtDown ? 1f : 0f;
        var physicalRt = (byte)Math.Clamp(
            (int)MathF.Round(mappedRtInput * byte.MaxValue),
            0,
            byte.MaxValue);
        _triggerBridge.SetHeld(mouseRtDown);
        var rtOverrideAllowed = mouseRtDown && leftTriggerDown;
        var rtOverridden = _triggerBridge.Poll(
            physicalRt,
            rtOverrideAllowed,
            out var overriddenRt,
            out _lastTriggerBridgeStatus);
        var rightTriggerDown = independentRightTriggerDown || (rtOverridden ? overriddenRt > 30 : mouseRtDown);
        var sab = profile.Sab;
        float lx;
        float ly;
        float leftTriggerValue;
        float rightTriggerValue;
        if (sab.Enabled)
        {
            var output = _sabOutput.Update(
                leftTriggerDown, rightTriggerDown,
                dt, sab);
            leftTriggerValue = output.LeftTrigger;
            rightTriggerValue = output.RightTrigger;
        }
        else
        {
            _sabOutput.Reset();
            leftTriggerValue = leftTriggerDown ? 1f : 0f;
            rightTriggerValue = rightTriggerDown ? 1f : 0f;
        }
        if (rtOverridden && overriddenRt <= 30 && !independentRightTriggerDown)
        {
            rightTriggerValue = 0f;
        }
        if (sab.Enabled)
        {
            _wasd.Reset();
            (lx, ly) = _sabOutput.UpdateLeftStick(leftUp, leftDown, leftLeft, leftRight, dt, sab);
        }
        else
        {
            (lx, ly) = _wasd.Update(leftUp, leftDown, leftLeft, leftRight, dt, profile);
        }
        var mouseToRightStick = layer?.MouseToRightStick ?? profile.MouseToRightStick;
        var (convertedMouseRx, convertedMouseRy) = mouseToRightStick
            ? _mouse.Update(frame.MouseDx, frame.MouseDy, dt, profile, layer?.RightStick ?? profile.RightStick)
            : ResetMouseStick();
        var (mouseRx, mouseRy) = SabOutputRamp.ApplyMouseRightStickStrength(
            convertedMouseRx, convertedMouseRy, sab);
        if (rightTriggerDown && leftTriggerDown)
        {
            var sequenceMouseVerticalDeadzone =
                Math.Clamp(frame.SequenceMouseRightStickVerticalDeadzonePercent / 100f, 0f, 0.99f);
            var mouseVerticalMagnitude = Math.Abs(mouseRy);
            mouseRy = mouseVerticalMagnitude <= sequenceMouseVerticalDeadzone
                ? 0f
                : MathF.CopySign(
                    (mouseVerticalMagnitude - sequenceMouseVerticalDeadzone) /
                    (1f - sequenceMouseVerticalDeadzone),
                    mouseRy);
        }
        if (rightTriggerDown && !leftTriggerDown)
        {
            var rtVerticalDeadzone =
                Math.Clamp(frame.MouseRightStickRtVerticalDeadzonePercent / 100f, 0f, 0.99f);
            var mouseVerticalMagnitude = Math.Abs(mouseRy);
            mouseRy = mouseVerticalMagnitude <= rtVerticalDeadzone
                ? 0f
                : MathF.CopySign(
                    (mouseVerticalMagnitude - rtVerticalDeadzone) /
                    (1f - rtVerticalDeadzone),
                    mouseRy);
            var mouseRtReduction = 1f - Math.Clamp(frame.MouseRightStickRtReductionPercent / 100f, 0f, 1f);
            mouseRx *= mouseRtReduction;
            mouseRy *= mouseRtReduction;
        }
        var (aimRx, aimRy) = frame.AimMovementEnabled
            ? _aimMouse.Update(frame.AimDx, frame.AimDy, dt, profile, layer?.RightStick ?? profile.RightStick)
            : ResetAimStick();
        var rightStickSettings = layer?.RightStick ?? profile.RightStick;
        var (keyRx, keyRy) = GetDigitalRightStickVector(
            rightUp, rightDown, rightLeft, rightRight, rightStickSettings.DigitalDirectionStrengthPercent);
        var (combinedMouseRx, combinedMouseRy) = CombineStickVectors(mouseRx, mouseRy, aimRx, aimRy);
        var (combinedKeyRx, combinedKeyRy) = CombineStickVectors(combinedMouseRx, combinedMouseRy, keyRx, keyRy);
        var (combinedSequenceRx, combinedSequenceRy) = CombineStickVectors(
            combinedKeyRx, combinedKeyRy,
            frame.SequenceRightStickX,
            frame.SequenceRightStickY);
        var (rx, ry) = CombineStickVectors(
            combinedSequenceRx, combinedSequenceRy,
            frame.JitterRightStickX, frame.JitterRightStickY);
        if (frame.UnmatchedPresetRightStickControlActive && rightTriggerDown && leftTriggerDown)
        {
            if (!_unmatchedPresetControlWasActive ||
                _unmatchedPresetDownDecayWasEnabled != frame.UnmatchedPresetRightStickDecayDownPercent ||
                (_unmatchedPresetDownDecayWasEnabled &&
                 Math.Abs(_unmatchedPresetDownDecayStartPercent -
                          frame.UnmatchedPresetRightStickDownPercent) > 0.0001f))
            {
                _unmatchedPresetDownDecayStartPercent = frame.UnmatchedPresetRightStickDownPercent;
                _unmatchedPresetDownDecayElapsedSeconds = 0f;
                _unmatchedPresetDownDecayWasEnabled = frame.UnmatchedPresetRightStickDecayDownPercent;
            }

            var downPercent = frame.UnmatchedPresetRightStickDownPercent;
            if (frame.UnmatchedPresetRightStickDecayDownPercent)
            {
                _unmatchedPresetDownDecayElapsedSeconds += Math.Max(0f, dt);
                downPercent = Math.Max(
                    0f,
                    _unmatchedPresetDownDecayStartPercent -
                    frame.UnmatchedPresetRightStickDecayRatePercentPerSecond *
                    _unmatchedPresetDownDecayElapsedSeconds);
            }

            var deadzone = Math.Clamp(frame.UnmatchedPresetRightStickVerticalDeadzonePercent / 100f, 0f, 0.99f);
            var verticalMagnitude = Math.Abs(ry);
            ry = verticalMagnitude <= deadzone
                ? 0f
                : MathF.CopySign((verticalMagnitude - deadzone) / (1f - deadzone), ry);
            ry *= 1f - Math.Clamp(frame.UnmatchedPresetRightStickVerticalReductionPercent / 100f, 0f, 1f);
            var randomDown = frame.UnmatchedPresetRightStickRandomizeDownPercent
                ? (Random.Shared.NextSingle() * 0.004f + 0.001f) *
                  (_unmatchedPresetDownDecayStartPercent > 0f
                      ? downPercent / _unmatchedPresetDownDecayStartPercent
                      : 0f)
                : 0f;
            ry = Math.Clamp(
                ry - (downPercent + randomDown) / 100f,
                -1f,
                1f);
        }
        else
        {
            _unmatchedPresetControlWasActive = false;
            _unmatchedPresetDownDecayWasEnabled = false;
            _unmatchedPresetDownDecayStartPercent = 0f;
            _unmatchedPresetDownDecayElapsedSeconds = 0f;
        }
        if (frame.UnmatchedPresetRightStickControlActive && rightTriggerDown && leftTriggerDown)
        {
            _unmatchedPresetControlWasActive = true;
        }

        var assistX = 0f;
        var assistY = 0f;
        var aimAssistTriggerActive = leftTriggerDown || rightTriggerDown;
        var aimAssistStrength = float.IsFinite(profile.AimAssistStrength)
            ? Math.Clamp(profile.AimAssistStrength, 0f, 2f)
            : 1f;
        if (aimSample.Active && aimAssistTriggerActive)
        {
            var yawError = Math.Clamp(aimSample.YawErrorDegrees, -MaxAimErrorDegrees, MaxAimErrorDegrees);
            var pitchError = Math.Clamp(aimSample.PitchErrorDegrees, -MaxAimErrorDegrees, MaxAimErrorDegrees);
            assistX = yawError * aimSample.OutputGain * aimSample.Weight;
            assistY = pitchError * aimSample.OutputGain * aimSample.Weight;
            if (rightStickSettings.InvertY) assistY = -assistY;
            if (!float.IsFinite(assistX)) assistX = 0f;
            if (!float.IsFinite(assistY)) assistY = 0f;

            var assistMagnitude = MathF.Sqrt(assistX * assistX + assistY * assistY);
            if (assistMagnitude > 0f && assistMagnitude < profile.AimAssistMinimumStick)
            {
                var scale = profile.AimAssistMinimumStick / assistMagnitude;
                assistX *= scale;
                assistY *= scale;
            }

            assistX *= aimAssistStrength;
            assistY *= aimAssistStrength;
            assistMagnitude = MathF.Sqrt(assistX * assistX + assistY * assistY);
            if (assistMagnitude > aimSample.MaxIncrement)
            {
                var scale = aimSample.MaxIncrement / assistMagnitude;
                assistX *= scale;
                assistY *= scale;
            }
        }

        var rightXBeforeAssist = rx;
        var rightYBeforeAssist = ry;
        if (assistX != 0f || assistY != 0f)
        {
            rx += assistX;
            ry += assistY;
            if (!float.IsFinite(rx)) rx = 0f;
            if (!float.IsFinite(ry)) ry = 0f;
            rx = Math.Clamp(rx, -1f, 1f);
            ry = Math.Clamp(ry, -1f, 1f);
            var finalMagnitude = MathF.Sqrt(rx * rx + ry * ry);
            if (finalMagnitude > 1f)
            {
                rx /= finalMagnitude;
                ry /= finalMagnitude;
            }
        }

        var finalRtOutput = (byte)Math.Clamp(
            (int)MathF.Round(rightTriggerValue * byte.MaxValue),
            0,
            byte.MaxValue);
        _lastTriggerBridgeStatus = _lastTriggerBridgeStatus with { OutputRt = finalRtOutput };

        if (_log is not null && _logLines < MaxLogLines)
        {
            _log.WriteLine(FormattableString.Invariant(
                $"{_clock.Elapsed.TotalMilliseconds:F2},{dt * 1000f:F3},{driverInput.PacketCount},{driverInput.GetPacketsSucceeded},{driverInput.Connected},{driverInput.PacketTotal},{driverInput.PacketDropped},{driverInput.AutoPassthrough},{driverInput.CallbackTotal},{frame.MouseDx},{frame.MouseDy},{frame.AimDx},{frame.AimDy},{mouseRx:F4},{mouseRy:F4},{aimSample.Active},{aimAssistTriggerActive},{aimAssistStrength:F2},{aimSample.Weight:F4},{aimSample.YawErrorDegrees:F4},{aimSample.PitchErrorDegrees:F4},{rightXBeforeAssist:F4},{rightYBeforeAssist:F4},{assistX:F4},{assistY:F4},{rx:F4},{ry:F4},{StickMath.ToAxis(rx)},{StickMath.ToAxis(ry)},{mappedRtInput:F4},{rtOverridden},{rightTriggerValue:F4}"));
            _logLines++;
        }

        var state = new GamepadState(
            lx,
            ly,
            rx,
            ry,
            IsBound(frame, GamepadTarget.ButtonA, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.ButtonB, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.ButtonX, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.ButtonY, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.LeftShoulder, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.RightShoulder, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.LeftThumb, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.RightThumb, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.Start, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.Back, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.Guide, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.DpadUp, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.DpadDown, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.DpadLeft, keyboardBindings, mouseBindings, macroTargets),
            IsBound(frame, GamepadTarget.DpadRight, keyboardBindings, mouseBindings, macroTargets),
            leftTriggerValue,
            rightTriggerValue);

        PublishMappedButtonChanges(_lastState, state);
        _lastState = state;
        _pad.Apply(state);
    }

    private void PublishMappedButtonChanges(GamepadState previous, GamepadState current)
    {
        ReadOnlySpan<GamepadTarget> buttons =
        [
            GamepadTarget.ButtonA, GamepadTarget.ButtonB, GamepadTarget.ButtonX, GamepadTarget.ButtonY,
            GamepadTarget.LeftShoulder, GamepadTarget.RightShoulder,
            GamepadTarget.LeftTrigger, GamepadTarget.RightTrigger,
            GamepadTarget.LeftThumb, GamepadTarget.RightThumb,
            GamepadTarget.Start, GamepadTarget.Back, GamepadTarget.Guide,
            GamepadTarget.DpadUp, GamepadTarget.DpadDown, GamepadTarget.DpadLeft, GamepadTarget.DpadRight
        ];

        foreach (var button in buttons)
        {
            var wasDown = IsGamepadButtonDown(previous, button);
            var isDown = IsGamepadButtonDown(current, button);
            if (wasDown != isDown)
            {
                MappedButtonChanged?.Invoke(button, isDown);
            }
        }
    }

    private static bool IsGamepadButtonDown(GamepadState state, GamepadTarget button) => button switch
    {
        GamepadTarget.ButtonA => state.A,
        GamepadTarget.ButtonB => state.B,
        GamepadTarget.ButtonX => state.X,
        GamepadTarget.ButtonY => state.Y,
        GamepadTarget.LeftShoulder => state.LeftShoulder,
        GamepadTarget.RightShoulder => state.RightShoulder,
        GamepadTarget.LeftTrigger => state.LeftTrigger > 0f,
        GamepadTarget.RightTrigger => state.RightTrigger > 0f,
        GamepadTarget.LeftThumb => state.LeftThumb,
        GamepadTarget.RightThumb => state.RightThumb,
        GamepadTarget.Start => state.Start,
        GamepadTarget.Back => state.Back,
        GamepadTarget.Guide => state.Guide,
        GamepadTarget.DpadUp => state.DpadUp,
        GamepadTarget.DpadDown => state.DpadDown,
        GamepadTarget.DpadLeft => state.DpadLeft,
        GamepadTarget.DpadRight => state.DpadRight,
        _ => false
    };

    private MappingLayer? ResolveLayer(InputSnapshot.Frame frame) =>
        frame.ActiveLayerIndex >= 0
        && frame.ActiveLayerIndex < _profile.Layers.Count
        && _profile.Layers[frame.ActiveLayerIndex].Enabled
            ? _profile.Layers[frame.ActiveLayerIndex]
            : null;

    private void ClearLayerSwitchInputs(InputSnapshot.Frame frame)
    {
        ClearGlobalStopInput(_profile.GlobalStopBinding, frame);
        ClearSwitchInputs(_profile.BaseLayerSwitchBindings, frame);
        foreach (var layer in _profile.Layers.Take(8))
        {
            ClearSwitchInputs(layer.SwitchBindings, frame);
        }
    }

    private HashSet<GamepadTarget> UpdateMacros(
        IReadOnlyList<MacroBinding> bindings,
        InputSnapshot.Frame frame,
        float deltaMs)
    {
        var activeIds = bindings.Select(binding => binding.Id).ToHashSet(StringComparer.Ordinal);
        foreach (var staleId in _macroStates.Keys.Where(id => !activeIds.Contains(id)).ToArray())
        {
            _macroStates.Remove(staleId);
        }

        var outputs = new HashSet<GamepadTarget>();
        var pressedKeys = frame.Keys.ToHashSet();
        var pressedMouseButtons = frame.MouseButtons.ToHashSet();
        foreach (var binding in bindings)
        {
            if (!_macroStates.TryGetValue(binding.Id, out var runtime))
            {
                runtime = new MacroRuntimeState();
                _macroStates.Add(binding.Id, runtime);
            }

            if (!binding.InputAssigned)
            {
                runtime.ToggledOn = false;
                runtime.PreviousTriggerDown = false;
                runtime.ResetPlayback();
                continue;
            }

            var triggerDown = binding.TriggerKind == ShiftTriggerKind.Keyboard
                ? pressedKeys.Contains(binding.VirtualKey)
                : pressedMouseButtons.Contains(binding.MouseButton);
            if (binding.TriggerKind == ShiftTriggerKind.Keyboard)
            {
                frame.Keys.Remove(binding.VirtualKey);
            }
            else
            {
                frame.MouseButtons.Remove(binding.MouseButton);
            }

            if (binding.Mode == ShiftMode.Toggle && triggerDown && !runtime.PreviousTriggerDown)
            {
                runtime.ToggledOn = !runtime.ToggledOn;
            }

            var active = binding.Mode == ShiftMode.Hold ? triggerDown : runtime.ToggledOn;
            runtime.PreviousTriggerDown = triggerDown;
            if (!active)
            {
                runtime.ResetPlayback();
                continue;
            }

            if (binding.IsSequence)
            {
                UpdateSequence(binding, runtime, deltaMs);
            }
            else
            {
                UpdateRepeatingButton(binding, runtime, deltaMs);
            }

            outputs.UnionWith(runtime.PressedTargets);
        }

        return outputs;
    }

    private static void UpdateRepeatingButton(MacroBinding binding, MacroRuntimeState runtime, float deltaMs)
    {
        if (runtime.PulseRemainingMs > 0)
        {
            runtime.PulseRemainingMs -= deltaMs;
            if (runtime.PulseRemainingMs <= 0)
            {
                runtime.PressedTargets.Remove(runtime.PulseTarget);
            }
        }

        if (runtime.NextPulseMs > 0)
        {
            runtime.NextPulseMs -= deltaMs;
        }

        if (runtime.NextPulseMs <= 0 && runtime.PulseRemainingMs <= 0)
        {
            runtime.PressedTargets.Add(binding.RepeatTarget);
            runtime.PulseTarget = binding.RepeatTarget;
            runtime.PulseRemainingMs = Math.Clamp(binding.PressDurationMs, 1, binding.RepeatIntervalMs);
            runtime.NextPulseMs = binding.RepeatIntervalMs +
                (binding.RandomDelayEnabled && binding.RandomDelayMaxMs > 0
                    ? Random.Shared.Next(binding.RandomDelayMaxMs + 1)
                    : 0);
        }
    }

    private static void UpdateSequence(MacroBinding binding, MacroRuntimeState runtime, float deltaMs)
    {
        var remaining = deltaMs;
        var operations = 0;
        while (operations++ < 1024)
        {
            if (runtime.WaitRemainingMs > 0)
            {
                if (remaining < runtime.WaitRemainingMs)
                {
                    runtime.WaitRemainingMs -= remaining;
                    return;
                }

                remaining -= runtime.WaitRemainingMs;
                runtime.WaitRemainingMs = 0;
            }

            if (binding.Steps.Count == 0)
            {
                return;
            }

            if (runtime.StepIndex >= binding.Steps.Count)
            {
                runtime.ReleaseAll();
                runtime.StepIndex = 0;
            }

            var step = binding.Steps[runtime.StepIndex++];
            switch (step.Kind)
            {
                case MacroStepKind.Press:
                    runtime.PressTarget(step.Target);
                    break;
                case MacroStepKind.Release:
                    runtime.ReleaseTarget(step.Target);
                    break;
                case MacroStepKind.Delay:
                    var delay = step.DurationMs +
                        (binding.RandomDelayEnabled && binding.RandomDelayMaxMs > 0
                            ? Random.Shared.Next(binding.RandomDelayMaxMs + 1)
                            : 0);
                    if (remaining < delay)
                    {
                        runtime.WaitRemainingMs = delay - remaining;
                        return;
                    }

                    remaining -= delay;
                    break;
            }

            if (remaining <= 0)
            {
                return;
            }
        }
    }

    private static void ClearGlobalStopInput(GlobalStopBinding binding, InputSnapshot.Frame frame)
    {
        if (!binding.InputAssigned)
        {
            return;
        }

        if (binding.Kind == ShiftTriggerKind.Keyboard)
        {
            frame.Keys.Remove(binding.VirtualKey);
        }
        else
        {
            frame.MouseButtons.Remove(binding.MouseButton);
        }
    }

    private static void ClearSwitchInputs(
        IEnumerable<LayerSwitchBinding> bindings,
        InputSnapshot.Frame frame)
    {
        foreach (var binding in bindings)
        {
            if (!binding.InputAssigned)
            {
                continue;
            }

            if (binding.Kind == ShiftTriggerKind.Keyboard)
            {
                frame.Keys.Remove(binding.VirtualKey);
            }
            else
            {
                frame.MouseButtons.Remove(binding.MouseButton);
            }
        }
    }

    private (float X, float Y) ResetMouseStick()
    {
        _mouse.Reset();
        return (0f, 0f);
    }

    private (float X, float Y) ResetAimStick()
    {
        _aimMouse.Reset();
        return (0f, 0f);
    }

    private static (float X, float Y) CombineStickVectors(float firstX, float firstY, float secondX, float secondY)
    {
        var x = firstX + secondX;
        var y = firstY + secondY;
        var magnitude = MathF.Sqrt(x * x + y * y);
        if (magnitude > 1f)
        {
            x /= magnitude;
            y /= magnitude;
        }

        return (x, y);
    }

    private static (float X, float Y) GetDigitalRightStickVector(
        bool up,
        bool down,
        bool left,
        bool right,
        float strengthPercent)
    {
        var x = (right ? 1f : 0f) - (left ? 1f : 0f);
        var y = (up ? 1f : 0f) - (down ? 1f : 0f);
        var magnitude = MathF.Sqrt(x * x + y * y);
        if (magnitude == 0f)
        {
            return (0f, 0f);
        }

        var strength = Math.Clamp(strengthPercent, 0f, 100f) / 100f;
        return (x / magnitude * strength, y / magnitude * strength);
    }

    private static bool IsBound(
        InputSnapshot.Frame frame,
        GamepadTarget target,
        IReadOnlyDictionary<int, GamepadTarget> keyboardBindings,
        IReadOnlyDictionary<MouseButton, GamepadTarget> mouseBindings,
        IReadOnlySet<GamepadTarget> macroTargets)
    {
        if (macroTargets.Contains(target))
        {
            return true;
        }

        foreach (var pair in keyboardBindings)
        {
            if (pair.Value == target && frame.Keys.Contains(pair.Key))
            {
                return true;
            }
        }

        foreach (var pair in mouseBindings)
        {
            if (pair.Value == target && frame.MouseButtons.Contains(pair.Key))
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsBoundToKeyboard(
        InputSnapshot.Frame frame,
        GamepadTarget target,
        IReadOnlyDictionary<int, GamepadTarget> keyboardBindings,
        IReadOnlyDictionary<int, List<GamepadTarget>> additionalKeyboardBindings)
    {
        if (keyboardBindings.Any(pair => pair.Value == target && frame.Keys.Contains(pair.Key)))
        {
            return true;
        }

        return additionalKeyboardBindings.Any(pair =>
            pair.Value.Contains(target) && frame.Keys.Contains(pair.Key));
    }

    private static bool IsBoundToMouse(
        InputSnapshot.Frame frame,
        GamepadTarget target,
        IReadOnlyDictionary<MouseButton, GamepadTarget> mouseBindings,
        IReadOnlyDictionary<MouseButton, List<GamepadTarget>> additionalMouseBindings)
    {
        if (mouseBindings.Any(pair => pair.Value == target && frame.MouseButtons.Contains(pair.Key)))
        {
            return true;
        }

        return additionalMouseBindings.Any(pair =>
            pair.Value.Contains(target) && frame.MouseButtons.Contains(pair.Key));
    }

    private sealed class MacroRuntimeState
    {
        public bool PreviousTriggerDown { get; set; }
        public bool ToggledOn { get; set; }
        public float PulseRemainingMs { get; set; }
        public GamepadTarget PulseTarget { get; set; }
        public float NextPulseMs { get; set; }
        public int StepIndex { get; set; }
        public float WaitRemainingMs { get; set; }
        public HashSet<GamepadTarget> PressedTargets { get; } = new();
        private Dictionary<GamepadTarget, int> PressCounts { get; } = new();

        public void PressTarget(GamepadTarget target)
        {
            PressCounts.TryGetValue(target, out var count);
            PressCounts[target] = count + 1;
            PressedTargets.Add(target);
        }

        public void ReleaseTarget(GamepadTarget target)
        {
            if (!PressCounts.TryGetValue(target, out var count))
            {
                PressedTargets.Remove(target);
                return;
            }

            if (count <= 1)
            {
                PressCounts.Remove(target);
                PressedTargets.Remove(target);
            }
            else
            {
                PressCounts[target] = count - 1;
            }
        }

        public void ReleaseAll()
        {
            PressedTargets.Clear();
            PressCounts.Clear();
        }

        public void ResetPlayback()
        {
            PulseRemainingMs = 0;
            PulseTarget = GamepadTarget.None;
            NextPulseMs = 0;
            StepIndex = 0;
            WaitRemainingMs = 0;
            ReleaseAll();
        }
    }
}
