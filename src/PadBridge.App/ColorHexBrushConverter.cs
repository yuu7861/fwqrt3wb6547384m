using System.Globalization;
using System.Windows.Data;
using System.Windows.Media;

namespace PadBridge.App;

internal sealed class ColorHexBrushConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, CultureInfo culture)
    {
        if (value is string colorHex)
        {
            try
            {
                var color = (System.Drawing.Color)System.Drawing.ColorTranslator.FromHtml(colorHex);
                return new SolidColorBrush(Color.FromRgb(color.R, color.G, color.B));
            }
            catch (ArgumentException)
            {
            }
        }

        return new SolidColorBrush(Color.FromRgb(90, 90, 90));
    }

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) =>
        Binding.DoNothing;
}
