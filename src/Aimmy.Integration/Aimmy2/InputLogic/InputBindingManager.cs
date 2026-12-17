using Gma.System.MouseKeyHook;
using System.Windows.Forms;

namespace InputLogic
{
    internal class InputBindingManager
    {
        private static readonly object HoldingSync = new();
        private static readonly Dictionary<string, bool> IsHolding = [];
        private readonly object _sync = new();
        private readonly Dictionary<string, string> _bindings = [];
        private IKeyboardMouseEvents? _mEvents;
        private string? _settingBindingId;

        public event Action<string, string>? OnBindingSet;
        public event Action<string>? OnBindingPressed;
        public event Action<string>? OnBindingReleased;

        public static bool IsHoldingBinding(string bindingId)
        {
            lock (HoldingSync)
            {
                return IsHolding.TryGetValue(bindingId, out var holding) && holding;
            }
        }

        public void SetupDefault(string bindingId, string keyCode)
        {
            lock (_sync)
            {
                _bindings[bindingId] = keyCode;
                lock (HoldingSync)
                {
                    IsHolding[bindingId] = false;
                }
            }

            OnBindingSet?.Invoke(bindingId, keyCode);
            EnsureHookEvents();
        }

        public void StartListeningForBinding(string bindingId)
        {
            lock (_sync)
            {
                _settingBindingId = bindingId;
            }

            EnsureHookEvents();
        }

        private void EnsureHookEvents()
        {
            lock (_sync)
            {
                if (_mEvents is not null)
                {
                    return;
                }

                _mEvents = Hook.GlobalEvents();
                _mEvents.KeyDown += GlobalHookKeyDown!;
                _mEvents.MouseDown += GlobalHookMouseDown!;
                _mEvents.KeyUp += GlobalHookKeyUp!;
                _mEvents.MouseUp += GlobalHookMouseUp!;
            }
        }

        public void UpdateInputState(string inputName, bool down) => ProcessInputState(inputName, down);

        public void ResetInputState()
        {
            List<string> released = [];
            lock (_sync)
            {
                lock (HoldingSync)
                {
                    foreach (var bindingId in _bindings.Keys)
                    {
                        if (IsHolding.TryGetValue(bindingId, out var isDown) && isDown)
                        {
                            IsHolding[bindingId] = false;
                            released.Add(bindingId);
                        }
                    }
                }
            }

            foreach (var bindingId in released)
            {
                OnBindingReleased?.Invoke(bindingId);
            }
        }

        private void ProcessInputState(string inputName, bool down)
        {
            string? changedBindingId = null;
            List<string> pressed = [];
            List<string> released = [];
            lock (_sync)
            {
                if (down && _settingBindingId is { } settingBindingId)
                {
                    _bindings[settingBindingId] = inputName;
                    _settingBindingId = null;
                    changedBindingId = settingBindingId;
                }
                else
                {
                    foreach (var binding in _bindings)
                    {
                        if (binding.Value != inputName)
                        {
                            continue;
                        }

                        lock (HoldingSync)
                        {
                            var wasDown = IsHolding.TryGetValue(binding.Key, out var current) && current;
                            if (wasDown == down)
                            {
                                continue;
                            }

                            IsHolding[binding.Key] = down;
                        }

                        (down ? pressed : released).Add(binding.Key);
                    }
                }
            }

            if (changedBindingId is not null)
            {
                OnBindingSet?.Invoke(changedBindingId, inputName);
            }

            foreach (var bindingId in pressed)
            {
                OnBindingPressed?.Invoke(bindingId);
            }

            foreach (var bindingId in released)
            {
                OnBindingReleased?.Invoke(bindingId);
            }
        }

        private void GlobalHookKeyDown(object sender, KeyEventArgs e) => ProcessInputState(e.KeyCode.ToString(), true);
        private void GlobalHookMouseDown(object sender, MouseEventArgs e) => ProcessInputState(e.Button.ToString(), true);
        private void GlobalHookKeyUp(object sender, KeyEventArgs e) => ProcessInputState(e.KeyCode.ToString(), false);
        private void GlobalHookMouseUp(object sender, MouseEventArgs e) => ProcessInputState(e.Button.ToString(), false);

        public void StopListening()
        {
            IKeyboardMouseEvents? events;
            lock (_sync)
            {
                events = _mEvents;
                _mEvents = null;
            }

            if (events is null)
            {
                return;
            }

            events.KeyDown -= GlobalHookKeyDown!;
            events.MouseDown -= GlobalHookMouseDown!;
            events.KeyUp -= GlobalHookKeyUp!;
            events.MouseUp -= GlobalHookMouseUp!;
            events.Dispose();
        }
    }
}
