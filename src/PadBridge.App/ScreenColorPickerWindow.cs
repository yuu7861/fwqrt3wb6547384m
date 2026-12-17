using System.Drawing;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace PadBridge.App;

internal sealed class ScreenColorPickerWindow : Window
{
    private readonly Canvas _canvas;
    private readonly Bitmap _capturedBitmap;
    private readonly bool _pickColor;
    private readonly System.Windows.Controls.Image _image;
    private readonly Grid _viewport;
    private readonly ScaleTransform _zoomTransform = new();
    private readonly TranslateTransform _panTransform = new();
    private double _zoom = 1;
    private System.Windows.Point _lastPanPoint;
    private bool _isPanning;

    public ScreenColorPickerWindow(byte[] screenCapture, bool pickColor)
    {
        _pickColor = pickColor;
        Title = "画面から色を取得";
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.NoResize;
        WindowState = WindowState.Maximized;
        WindowStartupLocation = WindowStartupLocation.Manual;
        Left = 0;
        Top = 0;
        Topmost = true;
        ShowInTaskbar = false;
        Cursor = Cursors.Cross;

        using var stream = new MemoryStream(screenCapture);
        using var sourceBitmap = new Bitmap(stream);
        _capturedBitmap = new Bitmap(sourceBitmap);
        var image = new BitmapImage();
        image.BeginInit();
        image.CacheOption = BitmapCacheOption.OnLoad;
        using var imageStream = new MemoryStream(screenCapture);
        image.StreamSource = imageStream;
        image.EndInit();
        image.Freeze();

        _viewport = new Grid
        {
            ClipToBounds = true,
            Background = System.Windows.Media.Brushes.Black
        };
        var zoomLayer = new Grid
        {
            RenderTransformOrigin = new System.Windows.Point(0, 0),
            RenderTransform = new TransformGroup
            {
                Children = new TransformCollection { _zoomTransform, _panTransform }
            }
        };
        _image = new System.Windows.Controls.Image
        {
            Source = image,
            Stretch = Stretch.Fill,
            IsHitTestVisible = false
        };
        zoomLayer.Children.Add(_image);
        _canvas = new Canvas
        {
            Background = new SolidColorBrush(System.Windows.Media.Color.FromArgb(1, 0, 0, 0)),
            Cursor = Cursors.Cross
        };
        zoomLayer.Children.Add(_canvas);
        _viewport.Children.Add(zoomLayer);
        var root = new Grid();
        root.Children.Add(_viewport);
        root.Children.Add(CreateInstructions());
        root.Children.Add(CreateZoomControls());
        Content = root;
        Loaded += (_, _) =>
        {
            UpdateImageLayout();
            Keyboard.Focus(_canvas);
        };
        SizeChanged += (_, _) => UpdateImageLayout();
        _canvas.MouseWheel += OnCanvasMouseWheel;
        _canvas.MouseRightButtonDown += OnPanMouseDown;
        _canvas.MouseRightButtonUp += OnPanMouseUp;
        _canvas.MouseMove += OnPanMouseMove;
        _canvas.MouseLeftButtonDown += OnCanvasMouseLeftButtonDown;
        KeyDown += OnKeyDown;
    }

    public double XPercent { get; private set; }
    public double YPercent { get; private set; }
    public System.Drawing.Color? SelectedColor { get; private set; }

    private UIElement CreateZoomControls()
    {
        var controls = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(20),
            Background = new SolidColorBrush(System.Windows.Media.Color.FromArgb(235, 27, 34, 48))
        };
        var zoomText = new TextBlock
        {
            Text = "1.0x",
            Foreground = System.Windows.Media.Brushes.White,
            VerticalAlignment = VerticalAlignment.Center,
            MinWidth = 45,
            TextAlignment = TextAlignment.Center,
            Margin = new Thickness(4, 0, 4, 0)
        };
        var zoomOut = new Button { Content = "−", Padding = new Thickness(9, 3, 9, 3), ToolTip = "縮小" };
        var zoomIn = new Button { Content = "+", Padding = new Thickness(9, 3, 9, 3), ToolTip = "拡大" };
        var reset = new Button { Content = "リセット", Padding = new Thickness(8, 3, 8, 3), Margin = new Thickness(4, 0, 0, 0) };
        zoomOut.Click += (_, _) => SetZoom(_zoom / 1.25, null, zoomText);
        zoomIn.Click += (_, _) => SetZoom(_zoom * 1.25, null, zoomText);
        reset.Click += (_, _) =>
        {
            _zoom = 1;
            _panTransform.X = 0;
            _panTransform.Y = 0;
            UpdateZoomTransform();
            zoomText.Text = "1.0x";
        };
        controls.Children.Add(zoomOut);
        controls.Children.Add(zoomText);
        controls.Children.Add(zoomIn);
        controls.Children.Add(reset);
        return controls;
    }

    private void UpdateImageLayout()
    {
        if (_canvas is null || ActualWidth <= 0 || ActualHeight <= 0)
        {
            return;
        }

        _image.Width = _viewport.ActualWidth;
        _image.Height = _viewport.ActualHeight;
        _canvas.Width = _viewport.ActualWidth;
        _canvas.Height = _viewport.ActualHeight;
    }

    private void OnCanvasMouseWheel(object sender, MouseWheelEventArgs e)
    {
        var zoomText = FindZoomText();
        SetZoom(_zoom * (e.Delta > 0 ? 1.25 : 0.8), e.GetPosition(_viewport), zoomText);
        e.Handled = true;
    }

    private TextBlock? FindZoomText() =>
        (Content as Grid)?.Children.OfType<StackPanel>()
        .SelectMany(panel => panel.Children.OfType<TextBlock>())
        .FirstOrDefault();

    private void SetZoom(double zoom, System.Windows.Point? anchor, TextBlock? zoomText)
    {
        var newZoom = Math.Clamp(zoom, 1, 8);
        if (anchor is System.Windows.Point point && _canvas.ActualWidth > 0 && _canvas.ActualHeight > 0)
        {
            var oldZoom = _zoom;
            _panTransform.X = point.X - (point.X - _panTransform.X) * (newZoom / oldZoom);
            _panTransform.Y = point.Y - (point.Y - _panTransform.Y) * (newZoom / oldZoom);
        }

        _zoom = newZoom;
        UpdateZoomTransform();
        if (zoomText is not null)
        {
            zoomText.Text = $"{_zoom:0.0}x";
        }
    }

    private void UpdateZoomTransform()
    {
        _zoomTransform.ScaleX = _zoom;
        _zoomTransform.ScaleY = _zoom;
    }

    private void OnPanMouseDown(object sender, MouseButtonEventArgs e)
    {
        if (_zoom <= 1)
        {
            return;
        }

        _isPanning = true;
        _lastPanPoint = e.GetPosition(_viewport);
        _canvas.CaptureMouse();
        _canvas.Cursor = Cursors.SizeAll;
        e.Handled = true;
    }

    private void OnPanMouseUp(object sender, MouseButtonEventArgs e)
    {
        if (!_isPanning)
        {
            return;
        }

        _isPanning = false;
        _canvas.ReleaseMouseCapture();
        _canvas.Cursor = Cursors.Cross;
        e.Handled = true;
    }

    private void OnPanMouseMove(object sender, MouseEventArgs e)
    {
        if (!_isPanning)
        {
            return;
        }

        var point = e.GetPosition(_viewport);
        var delta = point - _lastPanPoint;
        _panTransform.X += delta.X;
        _panTransform.Y += delta.Y;
        _lastPanPoint = point;
    }

    protected override void OnClosed(EventArgs e)
    {
        _capturedBitmap.Dispose();
        base.OnClosed(e);
    }

    private UIElement CreateInstructions()
    {
        var instruction = new TextBlock
        {
            Text = _pickColor
                ? "取得したい色をクリックしてください。拡大中はWASDまたは右ドラッグで移動。Escでキャンセル。"
                : "監視位置をクリックしてください。拡大中はWASDまたは右ドラッグで移動。Escでキャンセル。",
            Foreground = System.Windows.Media.Brushes.White,
            FontSize = 16,
            Margin = new Thickness(12, 8, 12, 8),
            VerticalAlignment = VerticalAlignment.Center
        };
        return new Border
        {
            Background = new SolidColorBrush(System.Windows.Media.Color.FromArgb(235, 27, 34, 48)),
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(20),
            Child = instruction
        };
    }

    private void OnCanvasMouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (_canvas.ActualWidth <= 0 || _canvas.ActualHeight <= 0)
        {
            return;
        }

        var point = e.GetPosition(_viewport);
        var sourceX = (point.X - _panTransform.X) / _zoom;
        var sourceY = (point.Y - _panTransform.Y) / _zoom;
        if (sourceX < 0 || sourceY < 0 ||
            sourceX >= _canvas.ActualWidth || sourceY >= _canvas.ActualHeight)
        {
            return;
        }

        var x = Math.Clamp((int)(sourceX / _canvas.ActualWidth * _capturedBitmap.Width), 0, _capturedBitmap.Width - 1);
        var y = Math.Clamp((int)(sourceY / _canvas.ActualHeight * _capturedBitmap.Height), 0, _capturedBitmap.Height - 1);
        XPercent = x / (double)_capturedBitmap.Width * 100;
        YPercent = y / (double)_capturedBitmap.Height * 100;
        if (_pickColor)
        {
            SelectedColor = _capturedBitmap.GetPixel(x, y);
        }

        DialogResult = true;
        e.Handled = true;
    }

    private void OnKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            DialogResult = false;
            e.Handled = true;
            return;
        }

        if (_zoom <= 1)
        {
            return;
        }

        var movement = Math.Max(20, Math.Min(_viewport.ActualWidth, _viewport.ActualHeight) * 0.05);
        switch (e.Key)
        {
            case Key.W:
                _panTransform.Y += movement;
                break;
            case Key.A:
                _panTransform.X += movement;
                break;
            case Key.S:
                _panTransform.Y -= movement;
                break;
            case Key.D:
                _panTransform.X -= movement;
                break;
            default:
                return;
        }

        e.Handled = true;
    }
}
