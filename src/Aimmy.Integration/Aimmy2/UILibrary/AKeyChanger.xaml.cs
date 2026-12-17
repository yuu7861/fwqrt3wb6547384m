using Other;
using System.Windows.Controls;

namespace Aimmy2.UILibrary
{
    /// <summary>
    /// Interaction logic for AKeyChanger.xaml
    /// </summary>
    public partial class AKeyChanger : System.Windows.Controls.UserControl
    {
        public AKeyChanger(string Text, string Keybind, string? tooltip = null)
        {
            InitializeComponent();
            KeyChangerTitle.Content = JapaneseLocalization.Translate(Text);

            if (!string.IsNullOrEmpty(tooltip))
            {
                var tt = new System.Windows.Controls.ToolTip { Content = JapaneseLocalization.Translate(tooltip) };
                if (TryFindResource("Tooltip") is System.Windows.Style style)
                    tt.Style = style;
                ToolTip = tt;
            }

            KeyNotifier.Content = KeybindNameManager.ConvertToRegularKey(Keybind);
        }

        public void EnableGamepadSelector(string bindingId, string currentBinding, Action<string> onSelected)
        {
            var choices = new (string Label, string Value)[]
            {
                ("A", "Xbox:A"), ("B", "Xbox:B"), ("X", "Xbox:X"), ("Y", "Xbox:Y"),
                ("LB", "Xbox:LB"), ("RB", "Xbox:RB"), ("LT", "Xbox:LT"), ("RT", "Xbox:RT"),
                ("左スティック押込", "Xbox:L3"), ("右スティック押込", "Xbox:R3"),
                ("方向上", "Xbox:DpadUp"), ("方向下", "Xbox:DpadDown"),
                ("方向左", "Xbox:DpadLeft"), ("方向右", "Xbox:DpadRight"),
                ("メニュー", "Xbox:Start"), ("表示", "Xbox:Back"), ("Xbox", "Xbox:Guide")
            };

            foreach (var (label, value) in choices)
            {
                GamepadSelector.Items.Add(new ComboBoxItem { Content = label, Tag = value });
            }

            KeyNotifierBorder.Width = 68;
            KeyNotifierBorder.Margin = new System.Windows.Thickness(0, 5, 118, 6);
            GamepadSelector.SelectedItem = GamepadSelector.Items
                .OfType<ComboBoxItem>()
                .FirstOrDefault(item => string.Equals(item.Tag?.ToString(), currentBinding, StringComparison.Ordinal));
            GamepadSelector.SelectionChanged += (_, _) =>
            {
                if (GamepadSelector.SelectedItem is ComboBoxItem { Tag: string value })
                {
                    KeyNotifier.Content = value["Xbox:".Length..];
                    onSelected(value);
                }
            };
            GamepadSelector.Visibility = System.Windows.Visibility.Visible;
            KeyNotifier.Content = currentBinding.StartsWith("Xbox:", StringComparison.Ordinal)
                ? currentBinding["Xbox:".Length..]
                : KeybindNameManager.ConvertToRegularKey(currentBinding);
            ToolTip = $"Xboxコントローラーのボタンから「{bindingId}」を設定できます。";
        }
    }
}