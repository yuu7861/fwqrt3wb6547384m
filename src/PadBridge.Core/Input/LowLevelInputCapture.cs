using System.Runtime.InteropServices;
using PadBridge.Core.Mapping;
using PadBridge.Core.Native;

namespace PadBridge.Core.Input;

/// <summary>
/// 低レベルフックで KBM を取得し、変換中はゲームへ生入力が届かないよう消費する。
/// フックはメッセージループのあるスレッド（WPF UI スレッド）で開始すること。
/// </summary>
public sealed class LowLevelInputCapture : IDisposable
{
    private readonly InputSnapshot _snapshot;
    private readonly Func<MappingProfile> _profile;
    private readonly NativeMethods.HookProc _keyboardProc;
    private readonly NativeMethods.HookProc _mouseProc;
    private IntPtr _keyboardHook;
    private IntPtr _mouseHook;
    private int _cursorHidden;
    private int _uiCaptureSuspended;
    private int _centerX;
    private int _centerY;
    private bool _recenterInProgress;
    private readonly HashSet<int> _pressedKeys = [];
    private readonly HashSet<int> _suppressedKeys = [];
    private readonly Dictionary<int, int> _activeKeyboardOutputKeys = [];
    private readonly Dictionary<int, int> _keyboardOutputPressCounts = [];
    private readonly HashSet<MouseButton> _pressedMouseButtons = [];
    private readonly HashSet<MouseButton> _suppressedMouseButtons = [];
    private readonly HashSet<LayerSwitchBinding> _previousSwitchInputs = [];
    private LayerSwitchBinding? _toggleBinding;
    private int _toggleSourceLayerIndex = -1;
    private int _toggledLayerIndex = -1;
    private LayerSwitchBinding? _heldSwitchBinding;
    private int _heldSwitchSourceLayerIndex = -1;
    private int _passThroughInputs;
    private bool _emergencyHotkeyLatched;

    public LowLevelInputCapture(InputSnapshot snapshot, Func<MappingProfile> profile)
    {
        _snapshot = snapshot;
        _profile = profile;
        _keyboardProc = KeyboardHook;
        _mouseProc = MouseHook;
    }

    public bool IsCapturing { get; private set; }

    public bool DeviceDetectionMode { get; set; }

    public bool UiCaptureSuspended
    {
        get => Volatile.Read(ref _uiCaptureSuspended) != 0;
        set
        {
            if (Interlocked.Exchange(ref _uiCaptureSuspended, value ? 1 : 0) == (value ? 1 : 0))
            {
                return;
            }

            if (value)
            {
                ReleaseMappedKeyboardOutputs();
                _pressedKeys.Clear();
                _pressedMouseButtons.Clear();
                _suppressedKeys.Clear();
                _suppressedMouseButtons.Clear();
                _snapshot.ClearPressedInputs();
                _snapshot.ClearMouseDelta();
                InputStateCleared?.Invoke();
                ShowCursorIfHidden();
            }
            else if (!PassThroughInputs && ActiveLayerCapturesMouseMotion)
            {
                RecenterCursor();
                HideCursorOnce();
            }
        }
    }

    public event Action? LayerSelectionChanged;
    public event Action? StopConnectionRequested;
    public event Action<int, bool>? KeyboardInputChanged;
    public event Action<MouseButton, bool>? MouseButtonInputChanged;
    public event Action? InputStateCleared;

    // When the KMDF filter is connected, movement comes from its packet ring.
    // Keep the hook for buttons and as a fallback for an unattached mouse.
    private int _driverPacketCaptureActive;
    public bool DriverPacketCaptureActive
    {
        get => Volatile.Read(ref _driverPacketCaptureActive) != 0;
        set
        {
            var active = value ? 1 : 0;
            if (Interlocked.Exchange(ref _driverPacketCaptureActive, active) == active)
            {
                return;
            }

            if (value && !UiCaptureSuspended && !PassThroughInputs && ActiveLayerCapturesMouseMotion)
            {
                RecenterCursor();
                HideCursorOnce();
            }
            else if (!value)
            {
                SetCursorAnchorToCurrentPosition();
                ShowCursorIfHidden();
            }
        }
    }

    public bool PassThroughInputs
    {
        get => Volatile.Read(ref _passThroughInputs) != 0;
        set
        {
            if (Interlocked.Exchange(ref _passThroughInputs, value ? 1 : 0) == (value ? 1 : 0))
            {
                return;
            }

            if (value)
            {
                ReleaseMappedKeyboardOutputs();
                _pressedKeys.Clear();
                _pressedMouseButtons.Clear();
                _suppressedKeys.Clear();
                _suppressedMouseButtons.Clear();
                _emergencyHotkeyLatched = false;
                ResetLayerSwitchState();
                _snapshot.ClearPressedInputs();
                _snapshot.SetActiveLayerIndex(-1);
                UpdateLayerSelection(_profile());
                InputStateCleared?.Invoke();
                ShowCursorIfHidden();
                LayerSelectionChanged?.Invoke();
                return;
            }

            if (!UiCaptureSuspended && ActiveLayerCapturesMouseMotion)
            {
                RecenterCursor();
                HideCursorOnce();
            }

            LayerSelectionChanged?.Invoke();
        }
    }

    public event Action<MouseDeviceInfo>? MouseDeviceClicked;

    public MouseDeviceInfo? LastMouseDevice { get; private set; }

    public bool HandleWindowMessage(int message, IntPtr lParam)
    {
        if (message != NativeMethods.WmInput)
        {
            return false;
        }

        ProcessRawInput(lParam);
        return true;
    }

    public void Start()
    {
        if (IsCapturing)
        {
            return;
        }

        var module = NativeMethods.GetModuleHandle(null);
        _keyboardHook = NativeMethods.SetWindowsHookEx(NativeMethods.WhKeyboardLl, _keyboardProc, module, 0);
        _mouseHook = NativeMethods.SetWindowsHookEx(NativeMethods.WhMouseLl, _mouseProc, module, 0);
        if (_keyboardHook == IntPtr.Zero || _mouseHook == IntPtr.Zero)
        {
            Stop();
            throw new InvalidOperationException("低レベル入力フックのインストールに失敗しました。");
        }

        IsCapturing = true;
        if (!PassThroughInputs && !UiCaptureSuspended && ActiveLayerCapturesMouseMotion)
        {
            RecenterCursor();
        }
    }

    public void Stop()
    {
        IsCapturing = false;
        ShowCursorIfHidden();
        if (_keyboardHook != IntPtr.Zero)
        {
            NativeMethods.UnhookWindowsHookEx(_keyboardHook);
            _keyboardHook = IntPtr.Zero;
        }

        if (_mouseHook != IntPtr.Zero)
        {
            NativeMethods.UnhookWindowsHookEx(_mouseHook);
            _mouseHook = IntPtr.Zero;
        }

        _snapshot.Reset();
        InputStateCleared?.Invoke();
        ReleaseMappedKeyboardOutputs();
        _pressedKeys.Clear();
        _pressedMouseButtons.Clear();
        _suppressedKeys.Clear();
        _suppressedMouseButtons.Clear();
        _emergencyHotkeyLatched = false;
        ResetLayerSwitchState();
    }

    public void Dispose() => Stop();

    public void RegisterRawInput(IntPtr target)
    {
        var devices = new[]
        {
            new NativeMethods.RawInputDevice
            {
                UsagePage = 0x01,
                Usage = 0x02,
                // WPF receives Button/Mouse messages through the legacy path.
                // RIDEV_NOLEGACY suppresses those messages and makes the whole
                // window appear hung, including the Detect button.
                Flags = NativeMethods.RidevInputsink,
                Target = target
            }
        };

        if (!NativeMethods.RegisterRawInputDevices(
                devices,
                (uint)devices.Length,
                (uint)Marshal.SizeOf<NativeMethods.RawInputDevice>()))
        {
            throw new InvalidOperationException("Raw Input の登録に失敗しました。");
        }
    }

    public void ProcessRawInput(IntPtr lParam)
    {
        uint size = 0;
        var headerSize = (uint)Marshal.SizeOf<NativeMethods.RawInputHeader>();
        if (NativeMethods.GetRawInputData(lParam, NativeMethods.RidInput, IntPtr.Zero, ref size, headerSize) == uint.MaxValue
            || size < (uint)Marshal.SizeOf<NativeMethods.RawInput>())
        {
            return;
        }

        var buffer = Marshal.AllocHGlobal((int)size);
        try
        {
            if (NativeMethods.GetRawInputData(lParam, NativeMethods.RidInput, buffer, ref size, headerSize) == uint.MaxValue)
            {
                return;
            }

            var raw = Marshal.PtrToStructure<NativeMethods.RawInput>(buffer);
            if (raw.Header.Type != NativeMethods.RimTypeMouse)
            {
                return;
            }

            LastMouseDevice = MouseDeviceDetector.TryGetInfo(raw.Header.Device);

            if (DeviceDetectionMode && raw.Mouse.ButtonFlags != 0)
            {
                var device = LastMouseDevice;
                if (device is not null)
                {
                    MouseDeviceClicked?.Invoke(device);
                }
            }

            // Do not use Raw Input for movement while the KMDF filter is in
            // capture mode.  The filter consumes the class packet before the
            // RIT creates a Raw Input record, so there is no record to read.
            // Movement is collected in MouseHook below; Raw Input remains
            // useful here for device identification and button detection.
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    private IntPtr KeyboardHook(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            var info = Marshal.PtrToStructure<NativeMethods.KbdLlHookStruct>(lParam);
            if ((info.Flags & NativeMethods.LlKhfInjected) == 0)
            {
                var vk = (int)info.VkCode;
                var message = wParam.ToInt32();
                var down = message is NativeMethods.WmKeyDown or NativeMethods.WmSysKeyDown;
                UpdateEmergencyHotkeyState(vk, down);
                if (!PassThroughInputs && !UiCaptureSuspended)
                {
                    var wasPressed = _pressedKeys.Contains(vk);
                    if (down)
                    {
                        _pressedKeys.Add(vk);
                    }
                    else
                    {
                        _pressedKeys.Remove(vk);
                    }

                    _snapshot.SetKey(vk, down);
                    KeyboardInputChanged?.Invoke(vk, down);
                    var profile = _profile();
                    var previousLayerIndex = _snapshot.ActiveLayerIndex;
                    var sourceLayer = GetActiveLayer(profile);
                    var sourceKeyboardBindings = sourceLayer?.KeyboardBindings ?? profile.KeyboardBindings;
                    var sourceAdditionalKeyboardBindings =
                        sourceLayer?.AdditionalKeyboardBindings ?? profile.AdditionalKeyboardBindings;
                    var sourceKeyboardOutputBindings = sourceLayer?.KeyboardOutputBindings ?? profile.KeyboardOutputBindings;
                    var stopBinding = profile.GlobalStopBinding;
                    if (MatchesStopBinding(stopBinding, ShiftTriggerKind.Keyboard, vk))
                    {
                        if (down && !wasPressed)
                        {
                            _suppressedKeys.Add(vk);
                            StopConnectionRequested?.Invoke();
                        }

                        if (!down)
                        {
                            _suppressedKeys.Remove(vk);
                        }

                        return 1;
                    }

                    UpdateLayerSelection(profile);
                    var switchedLayers = previousLayerIndex != _snapshot.ActiveLayerIndex;
                    var layer = GetActiveLayer(profile);
                    var keyboardBindings = layer?.KeyboardBindings ?? profile.KeyboardBindings;
                    var additionalKeyboardBindings =
                        layer?.AdditionalKeyboardBindings ?? profile.AdditionalKeyboardBindings;
                    if (down && !wasPressed && switchedLayers && !sourceKeyboardOutputBindings.ContainsKey(vk))
                    {
                        var switchTargets = new HashSet<GamepadTarget>();
                        if (sourceKeyboardBindings.TryGetValue(vk, out var switchTarget))
                        {
                            switchTargets.Add(switchTarget);
                        }

                        if (sourceAdditionalKeyboardBindings.TryGetValue(vk, out var additionalSwitchTargets))
                        {
                            switchTargets.UnionWith(additionalSwitchTargets);
                        }

                        _snapshot.SetLayerSwitchTargets(vk, switchTargets);
                    }
                    else if (!down)
                    {
                        _snapshot.SetLayerSwitchTargets(vk, null);
                    }
                    var isLayerTrigger = IsLayerSwitchKey(profile, ShiftTriggerKind.Keyboard, vk);
                    var keyboardOutputBindings = layer?.KeyboardOutputBindings ?? profile.KeyboardOutputBindings;
                    var switchOutputKey = 0;
                    var hasSwitchOutputBinding = down && !wasPressed && switchedLayers &&
                        sourceKeyboardOutputBindings.TryGetValue(vk, out switchOutputKey);
                    var shouldSuppress = false;

                    if (down)
                    {
                        if (hasSwitchOutputBinding || keyboardOutputBindings.TryGetValue(vk, out _))
                        {
                            var outputKey = hasSwitchOutputBinding
                                ? switchOutputKey
                                : keyboardOutputBindings[vk];
                            _snapshot.SetKey(vk, false);
                            if (outputKey == vk)
                            {
                                _suppressedKeys.Remove(vk);
                            }
                            else
                            {
                                PressMappedKeyboardOutput(vk, outputKey);
                                shouldSuppress = true;
                            }
                        }
                        else
                        {
                            shouldSuppress = IsKeyboardBinding(profile, vk) || isLayerTrigger;
                            if (keyboardBindings.ContainsKey(vk))
                            {
                                _snapshot.SetKey(vk, true);
                            }
                        }

                        if (shouldSuppress)
                        {
                            _suppressedKeys.Add(vk);
                        }
                    }
                    else if (_activeKeyboardOutputKeys.TryGetValue(vk, out var outputKey))
                    {
                        _snapshot.SetKey(vk, false);
                        ReleaseMappedKeyboardOutput(vk, outputKey);
                        shouldSuppress = outputKey != vk;
                        if (!shouldSuppress)
                        {
                            _suppressedKeys.Remove(vk);
                        }
                    }
                    else
                    {
                        shouldSuppress = _suppressedKeys.Remove(vk);
                    }

                    if (shouldSuppress)
                    {
                        return 1;
                    }
                }
            }
        }

        return NativeMethods.CallNextHookEx(_keyboardHook, nCode, wParam, lParam);
    }

    private void UpdateEmergencyHotkeyState(int virtualKey, bool down)
    {
        const int leftControl = 0xA2;
        const int rightControl = 0xA3;
        const int leftAlt = 0xA4;
        const int rightAlt = 0xA5;
        const int f12 = 0x7B;

        var controlPressed =
            IsKeyCurrentlyDown(leftControl, virtualKey, down) ||
            IsKeyCurrentlyDown(rightControl, virtualKey, down);
        var altPressed =
            IsKeyCurrentlyDown(leftAlt, virtualKey, down) ||
            IsKeyCurrentlyDown(rightAlt, virtualKey, down);
        var f12Pressed = IsKeyCurrentlyDown(f12, virtualKey, down);

        if (controlPressed && altPressed && f12Pressed)
        {
            if (!_emergencyHotkeyLatched)
            {
                _emergencyHotkeyLatched = true;
                StopConnectionRequested?.Invoke();
            }
        }
        else
        {
            _emergencyHotkeyLatched = false;
        }
    }

    private static bool IsKeyCurrentlyDown(int virtualKey, int eventVirtualKey, bool eventDown) =>
        eventVirtualKey == virtualKey
            ? eventDown
            : (NativeMethods.GetAsyncKeyState(virtualKey) & 0x8000) != 0;

    private void PressMappedKeyboardOutput(int sourceKey, int outputKey)
    {
        if (_activeKeyboardOutputKeys.ContainsKey(sourceKey))
        {
            return;
        }

        _activeKeyboardOutputKeys.Add(sourceKey, outputKey);
        _keyboardOutputPressCounts.TryGetValue(outputKey, out var pressCount);
        _keyboardOutputPressCounts[outputKey] = pressCount + 1;
        if (pressCount == 0)
        {
            NativeMethods.keybd_event((byte)outputKey, 0, 0, UIntPtr.Zero);
        }
    }

    private void ReleaseMappedKeyboardOutput(int sourceKey, int outputKey)
    {
        _activeKeyboardOutputKeys.Remove(sourceKey);
        if (!_keyboardOutputPressCounts.TryGetValue(outputKey, out var pressCount))
        {
            return;
        }

        if (pressCount <= 1)
        {
            _keyboardOutputPressCounts.Remove(outputKey);
            NativeMethods.keybd_event((byte)outputKey, 0, NativeMethods.KeyeventfKeyup, UIntPtr.Zero);
        }
        else
        {
            _keyboardOutputPressCounts[outputKey] = pressCount - 1;
        }
    }

    private void ReleaseMappedKeyboardOutputs()
    {
        foreach (var outputKey in _keyboardOutputPressCounts.Keys)
        {
            NativeMethods.keybd_event((byte)outputKey, 0, NativeMethods.KeyeventfKeyup, UIntPtr.Zero);
        }

        _activeKeyboardOutputKeys.Clear();
        _keyboardOutputPressCounts.Clear();
    }

    private IntPtr MouseHook(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            var info = Marshal.PtrToStructure<NativeMethods.MsLlHookStruct>(lParam);
            if ((info.Flags & NativeMethods.LlMhfInjected) == 0 && !PassThroughInputs && !UiCaptureSuspended)
            {
                var message = wParam.ToInt32();
                if (message == NativeMethods.WmMouseMove)
                {
                    // The filter consumes movement only from its matched mouse.
                    // Let other mice keep moving the cursor while the filter
                    // supplies captured movement to the converter.
                    if (DriverPacketCaptureActive)
                    {
                        return NativeMethods.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                    }

                    if (!IsMouseMotionBound())
                    {
                        ShowCursorIfHidden();
                        return NativeMethods.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
                    }

                    // Without the filter, use cursor displacement as a
                    // fallback and consume the legacy movement event.
                    var dx = info.Pt.X - _centerX;
                    var dy = info.Pt.Y - _centerY;
                    if (dx != 0 || dy != 0)
                    {
                        _snapshot.AddMouseDelta(dx, dy);
                    }

                    RecenterCursor();
                    HideCursorOnce();
                    return 1;
                }

                if (TryMapMouseButton(message, info.MouseData, out var button, out var down))
                {
                    var wasPressed = _pressedMouseButtons.Contains(button);
                    if (down)
                    {
                        _pressedMouseButtons.Add(button);
                    }
                    else
                    {
                        _pressedMouseButtons.Remove(button);
                    }

                    _snapshot.SetMouseButton(button, down);
                    MouseButtonInputChanged?.Invoke(button, down);
                    var profile = _profile();
                    if (MatchesStopBinding(profile.GlobalStopBinding, ShiftTriggerKind.Mouse, (int)button))
                    {
                        if (down && !wasPressed)
                        {
                            _suppressedMouseButtons.Add(button);
                            StopConnectionRequested?.Invoke();
                        }

                        if (!down)
                        {
                            _suppressedMouseButtons.Remove(button);
                        }

                        return 1;
                    }

                    UpdateLayerSelection(profile);

                    var isLayerTrigger = IsLayerSwitchKey(profile, ShiftTriggerKind.Mouse, (int)button);
                    var shouldSuppress = isLayerTrigger || IsMouseBinding(profile, button);
                    if (down && shouldSuppress)
                    {
                        _suppressedMouseButtons.Add(button);
                    }

                    if (!down)
                    {
                        shouldSuppress |= _suppressedMouseButtons.Remove(button);
                    }

                    if (shouldSuppress)
                    {
                        return 1;
                    }
                }
            }
        }

        return NativeMethods.CallNextHookEx(_mouseHook, nCode, wParam, lParam);
    }

    private bool IsKeyboardBinding(MappingProfile profile, int vk)
    {
        var layer = GetActiveLayer(profile);
        var additionalKeyboardBindings = layer?.AdditionalKeyboardBindings ?? profile.AdditionalKeyboardBindings;
        var mapped = layer is null
            ? profile.KeyboardBindings.ContainsKey(vk) || profile.KeyboardOutputBindings.ContainsKey(vk) ||
                profile.AdditionalKeyboardBindings.ContainsKey(vk)
            : layer.KeyboardBindings.ContainsKey(vk) || layer.KeyboardOutputBindings.ContainsKey(vk) ||
                additionalKeyboardBindings.ContainsKey(vk);
        var macros = layer?.MacroBindings ?? profile.MacroBindings;
        return mapped || macros.Any(binding =>
            binding.InputAssigned && binding.TriggerKind == ShiftTriggerKind.Keyboard &&
            binding.VirtualKey == vk);
    }

    private bool IsMouseBinding(MappingProfile profile, MouseButton button)
    {
        var layer = GetActiveLayer(profile);
        var additionalMouseBindings = layer?.AdditionalMouseBindings ?? profile.AdditionalMouseBindings;
        var mapped = layer is null
            ? profile.MouseBindings.ContainsKey(button) || additionalMouseBindings.ContainsKey(button)
            : layer.MouseBindings.ContainsKey(button) || additionalMouseBindings.ContainsKey(button);
        var macros = layer?.MacroBindings ?? profile.MacroBindings;
        return mapped || macros.Any(binding =>
            binding.InputAssigned && binding.TriggerKind == ShiftTriggerKind.Mouse &&
            binding.MouseButton == button);
    }

    private bool IsMouseMotionBound()
    {
        var profile = _profile();
        return GetActiveLayer(profile)?.MouseToRightStick ?? profile.MouseToRightStick;
    }

    private MappingLayer? GetActiveLayer(MappingProfile profile)
    {
        var index = _snapshot.ActiveLayerIndex;
        return index >= 0 && index < profile.Layers.Count && profile.Layers[index].Enabled
            ? profile.Layers[index]
            : null;
    }

    private void UpdateLayerSelection(MappingProfile profile)
    {
        var previousIndex = _snapshot.ActiveLayerIndex;
        var pressedBindings = new HashSet<LayerSwitchBinding>();
        foreach (var (_, bindings) in EnumerateSwitchBindings(profile))
        {
            foreach (var binding in bindings)
            {
                if (binding.InputAssigned && IsSwitchInputPressed(binding))
                {
                    pressedBindings.Add(binding);
                }
            }
        }

        var justPressed = pressedBindings
            .Where(binding => !_previousSwitchInputs.Contains(binding))
            .ToHashSet();
        _previousSwitchInputs.Clear();
        _previousSwitchInputs.UnionWith(pressedBindings);

        var selectedLayerIndex = previousIndex;
        if (_heldSwitchBinding is not null)
        {
            if (pressedBindings.Contains(_heldSwitchBinding))
            {
                selectedLayerIndex = _heldSwitchBinding.TargetLayerIndex - 1;
            }
            else
            {
                selectedLayerIndex = _heldSwitchSourceLayerIndex;
                _heldSwitchBinding = null;
                _heldSwitchSourceLayerIndex = -1;
            }
        }

        if (_heldSwitchBinding is null)
        {
            if (_toggleBinding is not null && selectedLayerIndex == _toggledLayerIndex &&
                justPressed.Contains(_toggleBinding))
            {
                _toggledLayerIndex = _toggleSourceLayerIndex;
                selectedLayerIndex = _toggledLayerIndex;
                _toggleBinding = null;
            }
            else
            {
                var sourceBindings = GetSwitchBindings(profile, selectedLayerIndex);
                var heldBinding = sourceBindings.FirstOrDefault(binding =>
                    binding.InputAssigned && binding.Mode == ShiftMode.Hold &&
                    binding.TargetLayerIndex - 1 != selectedLayerIndex &&
                    pressedBindings.Contains(binding));
                if (heldBinding is not null)
                {
                    _heldSwitchSourceLayerIndex = selectedLayerIndex;
                    _heldSwitchBinding = heldBinding;
                    selectedLayerIndex = heldBinding.TargetLayerIndex - 1;
                }
                else
                {
                    var toggleBinding = sourceBindings.FirstOrDefault(binding =>
                        binding.InputAssigned && binding.Mode == ShiftMode.Toggle &&
                        binding.TargetLayerIndex - 1 != selectedLayerIndex &&
                        justPressed.Contains(binding));
                    if (toggleBinding is not null)
                    {
                        _toggleSourceLayerIndex = selectedLayerIndex;
                        _toggledLayerIndex = toggleBinding.TargetLayerIndex - 1;
                        _toggleBinding = toggleBinding;
                        selectedLayerIndex = _toggledLayerIndex;
                    }
                    else
                    {
                        var oneWayBinding = sourceBindings.FirstOrDefault(binding =>
                            binding.InputAssigned && binding.Mode == ShiftMode.OneWay &&
                            binding.TargetLayerIndex - 1 != selectedLayerIndex &&
                            justPressed.Contains(binding));
                        if (oneWayBinding is not null)
                        {
                            selectedLayerIndex = oneWayBinding.TargetLayerIndex - 1;
                            _toggleBinding = null;
                            _toggleSourceLayerIndex = -1;
                            _toggledLayerIndex = -1;
                        }
                    }
                }
            }
        }

        _snapshot.SetActiveLayerIndex(selectedLayerIndex);
        if (previousIndex != selectedLayerIndex)
        {
            _suppressedKeys.UnionWith(_pressedKeys);
            _suppressedMouseButtons.UnionWith(_pressedMouseButtons);
            _snapshot.ClearPressedInputs();
            _snapshot.ClearMouseDelta();
            if (!UiCaptureSuspended && IsMouseMotionBound())
            {
                RecenterCursor();
                HideCursorOnce();
            }
            else
            {
                ShowCursorIfHidden();
            }

            LayerSelectionChanged?.Invoke();
        }
    }

    private static IEnumerable<(int SourceLayerIndex, List<LayerSwitchBinding> Bindings)> EnumerateSwitchBindings(
        MappingProfile profile)
    {
        yield return (-1, profile.BaseLayerSwitchBindings);
        for (var index = 0; index < Math.Min(8, profile.Layers.Count); index++)
        {
            var layer = profile.Layers[index];
            if (layer.Enabled)
            {
                yield return (index, layer.SwitchBindings);
            }
        }
    }

    private static List<LayerSwitchBinding> GetSwitchBindings(MappingProfile profile, int sourceLayerIndex)
    {
        if (sourceLayerIndex < 0)
        {
            return profile.BaseLayerSwitchBindings;
        }

        return sourceLayerIndex < profile.Layers.Count && profile.Layers[sourceLayerIndex].Enabled
            ? profile.Layers[sourceLayerIndex].SwitchBindings
            : [];
    }

    private bool IsSwitchInputPressed(LayerSwitchBinding binding) =>
        binding.Kind == ShiftTriggerKind.Keyboard
            ? _pressedKeys.Contains(binding.VirtualKey)
            : _pressedMouseButtons.Contains(binding.MouseButton);

    private static bool IsLayerSwitchKey(MappingProfile profile, ShiftTriggerKind kind, int inputCode) =>
        EnumerateSwitchBindings(profile).Any(entry => entry.Bindings.Any(binding =>
            binding.InputAssigned && binding.Kind == kind &&
            (kind == ShiftTriggerKind.Keyboard ? binding.VirtualKey : (int)binding.MouseButton) == inputCode));

    private static bool MatchesStopBinding(GlobalStopBinding binding, ShiftTriggerKind kind, int inputCode) =>
        binding.InputAssigned && binding.Kind == kind &&
        (kind == ShiftTriggerKind.Keyboard ? binding.VirtualKey : (int)binding.MouseButton) == inputCode;

    private void ResetLayerSwitchState()
    {
        _previousSwitchInputs.Clear();
        _toggleBinding = null;
        _toggleSourceLayerIndex = -1;
        _toggledLayerIndex = -1;
        _heldSwitchBinding = null;
        _heldSwitchSourceLayerIndex = -1;
    }

    public int ActiveLayerIndex => _snapshot.ActiveLayerIndex;

    public bool ActiveLayerCapturesMouseMotion
    {
        get
        {
            var profile = _profile();
            return GetActiveLayer(profile)?.MouseToRightStick ?? profile.MouseToRightStick;
        }
    }

    private void RecenterCursor()
    {
        if (_recenterInProgress || DriverPacketCaptureActive)
        {
            return;
        }

        _centerX = NativeMethods.GetSystemMetrics(0) / 2;
        _centerY = NativeMethods.GetSystemMetrics(1) / 2;
        _recenterInProgress = true;
        try
        {
            NativeMethods.SetCursorPos(_centerX, _centerY);
        }
        finally
        {
            _recenterInProgress = false;
        }
    }

    private void SetCursorAnchorToCurrentPosition()
    {
        if (NativeMethods.GetCursorPos(out var point))
        {
            _centerX = point.X;
            _centerY = point.Y;
        }
    }

    private static bool TryMapMouseButton(int message, uint mouseData, out MouseButton button, out bool down)
    {
        button = MouseButton.Left;
        down = false;
        switch (message)
        {
            case NativeMethods.WmLButtonDown:
                button = MouseButton.Left; down = true; return true;
            case NativeMethods.WmLButtonUp:
                button = MouseButton.Left; down = false; return true;
            case NativeMethods.WmRButtonDown:
                button = MouseButton.Right; down = true; return true;
            case NativeMethods.WmRButtonUp:
                button = MouseButton.Right; down = false; return true;
            case NativeMethods.WmMButtonDown:
                button = MouseButton.Middle; down = true; return true;
            case NativeMethods.WmMButtonUp:
                button = MouseButton.Middle; down = false; return true;
            case NativeMethods.WmXButtonDown:
            case NativeMethods.WmXButtonUp:
                down = message == NativeMethods.WmXButtonDown;
                button = ((mouseData >> 16) & 0xFFFF) == 2 ? MouseButton.X2 : MouseButton.X1;
                return true;
            default:
                return false;
        }
    }

    private void HideCursorOnce()
    {
        if (_cursorHidden != 0)
        {
            return;
        }

        NativeMethods.ShowCursor(false);
        _cursorHidden = 1;
    }

    private void ShowCursorIfHidden()
    {
        if (_cursorHidden == 0)
        {
            return;
        }

        NativeMethods.ShowCursor(true);
        _cursorHidden = 0;
    }
}
