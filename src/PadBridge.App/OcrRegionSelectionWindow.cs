using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;

namespace PadBridge.App;

internal sealed class OcrRegionSelectionWindow : Window
{
    private readonly Canvas _canvas;
    private readonly Rectangle _selectionRectangle;
    private readonly Grid _viewport;
    private readonly Image _image;
    private readonly ScaleTransform _zoomTransform = new();
    private readonly TranslateTransform _panTransform = new();
    private Point _selectionStart;
    private Point _selectionEnd;
    private Point _lastPanPoint;
    private double _zoom = 1;
    private bool _isSelecting;
    private bool _isPanning;

    public OcrRegionSelectionWindow(
        byte[] screenCapture,
        string title = "OCR認識範囲の選択",
        string instructionText = "OCRで読む武器名をマウスで四角く囲んでください。Enterで確定、Escでキャンセル。")
    {
        Title = title;
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.NoResize;
        WindowState = WindowState.Maximized;
        WindowStartupLocation = WindowStartupLocation.Manual;
        Left = 0;
        Top = 0;
        Topmost = true;
        ShowInTaskbar = false;
        Background = Brushes.Black;
        Cursor = Cursors.Cross;

        _viewport = new Grid { ClipToBounds = true, Background = Brushes.Black };
        var zoomLayer = new Grid
        {
            RenderTransformOrigin = new Point(0, 0),
            RenderTransform = new TransformGroup
            {
                Children = new TransformCollection { _zoomTransform, _panTransform }
            }
        };
        _image = new Image { Stretch = Stretch.Fill, IsHitTestVisible = false };
        _canvas = new Canvas { Background = Brushes.Transparent, Cursor = Cursors.Cross };
        _selectionRectangle = new Rectangle
        {
            Stroke = new SolidColorBrush(Color.FromRgb(98, 215, 255)),
            StrokeThickness = 2,
            Fill = new SolidColorBrush(Color.FromArgb(45, 98, 215, 255)),
            Visibility = Visibility.Collapsed
        };
        _canvas.Children.Add(_selectionRectangle);

        using (var stream = new MemoryStream(screenCapture))
        {
            var screenshot = new BitmapImage();
            screenshot.BeginInit();
            screenshot.CacheOption = BitmapCacheOption.OnLoad;
            screenshot.StreamSource = stream;
            screenshot.EndInit();
            screenshot.Freeze();
            _image.Source = screenshot;
        }

        _canvas.Background = new SolidColorBrush(Color.FromArgb(45, 0, 0, 0));
        zoomLayer.Children.Add(_image);
        zoomLayer.Children.Add(_canvas);
        _viewport.Children.Add(zoomLayer);
        var root = new Grid();
        root.Children.Add(_viewport);
        root.Children.Add(CreateInstructions(instructionText));
        root.Children.Add(CreateZoomControls());
        Content = root;

        _canvas.MouseLeftButtonDown += OnSelectionMouseDown;
        _canvas.MouseMove += OnSelectionMouseMove;
        _canvas.MouseLeftButtonUp += OnSelectionMouseUp;
        _canvas.MouseWheel += OnCanvasMouseWheel;
        _canvas.MouseRightButtonDown += OnPanMouseDown;
        _canvas.MouseRightButtonUp += OnPanMouseUp;
        KeyDown += OnKeyDown;
        Loaded += (_, _) => UpdateImageLayout();
        SizeChanged += (_, _) => UpdateImageLayout();
    }

    public double RegionXPercent { get; private set; }
    public double RegionYPercent { get; private set; }
    public double RegionWidthPercent { get; private set; }
    public double RegionHeightPercent { get; private set; }

    private UIElement CreateInstructions(string instructionText)
    {
        var panel = new DockPanel
        {
            LastChildFill = false,
            Margin = new Thickness(20),
            VerticalAlignment = VerticalAlignment.Top,
            Background = new SolidColorBrush(Color.FromArgb(235, 27, 34, 48))
        };
        var instruction = new TextBlock
        {
            Text = $"{instructionText} ホイールまたは右上の＋/−で拡大・縮小、拡大中は右ドラッグまたはWASDで移動できます。",
            Foreground = Brushes.White,
            FontSize = 16,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(12, 8, 12, 8)
        };
        DockPanel.SetDock(instruction, Dock.Left);
        panel.Children.Add(instruction);

        var confirmButton = new Button
        {
            Content = "この範囲を使う",
            Padding = new Thickness(12, 7, 12, 7),
            Margin = new Thickness(8, 5, 6, 5),
            VerticalAlignment = VerticalAlignment.Center
        };
        confirmButton.Click += (_, _) => ConfirmSelection();
        DockPanel.SetDock(confirmButton, Dock.Right);
        panel.Children.Add(confirmButton);

        var cancelButton = new Button
        {
            Content = "キャンセル",
            Padding = new Thickness(12, 7, 12, 7),
            Margin = new Thickness(6, 5, 8, 5),
            VerticalAlignment = VerticalAlignment.Center
        };
        cancelButton.Click += (_, _) => DialogResult = false;
        DockPanel.SetDock(cancelButton, Dock.Right);
        panel.Children.Add(cancelButton);
        return panel;
    }

    private UIElement CreateZoomControls()
    {
        var controls = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(20),
            Background = new SolidColorBrush(Color.FromArgb(235, 27, 34, 48))
        };
        var zoomText = new TextBlock
        {
            Text = "1.0x",
            Foreground = Brushes.White,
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
        if (_viewport.ActualWidth <= 0 || _viewport.ActualHeight <= 0)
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
        SetZoom(_zoom * (e.Delta > 0 ? 1.25 : 0.8), e.GetPosition(_viewport), FindZoomText());
        e.Handled = true;
    }

    private TextBlock? FindZoomText() =>
        (Content as Grid)?.Children.OfType<StackPanel>()
        .SelectMany(panel => panel.Children.OfType<TextBlock>())
        .FirstOrDefault();

    private void SetZoom(double zoom, Point? anchor, TextBlock? zoomText)
    {
        var newZoom = Math.Clamp(zoom, 1, 32);
        if (anchor is Point point && _canvas.ActualWidth > 0 && _canvas.ActualHeight > 0)
        {
            _panTransform.X = point.X - (point.X - _panTransform.X) * (newZoom / _zoom);
            _panTransform.Y = point.Y - (point.Y - _panTransform.Y) * (newZoom / _zoom);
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

    private void OnSelectionMouseDown(object sender, MouseButtonEventArgs e)
    {
        _selectionStart = ClampToCanvas(e.GetPosition(_canvas));
        _selectionEnd = _selectionStart;
        _isSelecting = true;
        _selectionRectangle.Visibility = Visibility.Visible;
        _canvas.CaptureMouse();
        UpdateSelectionRectangle();
        e.Handled = true;
    }

    private void OnSelectionMouseMove(object sender, MouseEventArgs e)
    {
        if (_isPanning)
        {
            var point = e.GetPosition(_viewport);
            var delta = point - _lastPanPoint;
            _panTransform.X += delta.X;
            _panTransform.Y += delta.Y;
            _lastPanPoint = point;
            return;
        }

        if (!_isSelecting)
        {
            return;
        }

        _selectionEnd = ClampToCanvas(e.GetPosition(_canvas));
        UpdateSelectionRectangle();
    }

    private void OnSelectionMouseUp(object sender, MouseButtonEventArgs e)
    {
        if (!_isSelecting)
        {
            return;
        }

        _selectionEnd = ClampToCanvas(e.GetPosition(_canvas));
        _isSelecting = false;
        _canvas.ReleaseMouseCapture();
        UpdateSelectionRectangle();
        e.Handled = true;
    }

    private void UpdateSelectionRectangle()
    {
        var left = Math.Min(_selectionStart.X, _selectionEnd.X);
        var top = Math.Min(_selectionStart.Y, _selectionEnd.Y);
        _selectionRectangle.Width = Math.Abs(_selectionEnd.X - _selectionStart.X);
        _selectionRectangle.Height = Math.Abs(_selectionEnd.Y - _selectionStart.Y);
        Canvas.SetLeft(_selectionRectangle, left);
        Canvas.SetTop(_selectionRectangle, top);
    }

    private Point ClampToCanvas(Point point) =>
        new(Math.Clamp(point.X, 0, _canvas.ActualWidth), Math.Clamp(point.Y, 0, _canvas.ActualHeight));

    private void OnKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            DialogResult = false;
            e.Handled = true;
        }
        else if (e.Key == Key.Enter)
        {
            ConfirmSelection();
            e.Handled = true;
        }
        else if (_zoom > 1)
        {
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

    private void ConfirmSelection()
    {
        var width = Math.Abs(_selectionEnd.X - _selectionStart.X);
        var height = Math.Abs(_selectionEnd.Y - _selectionStart.Y);
        if (width < 4 || height < 4 || _canvas.ActualWidth <= 0 || _canvas.ActualHeight <= 0)
        {
            return;
        }

        RegionXPercent = Math.Min(_selectionStart.X, _selectionEnd.X) / _canvas.ActualWidth * 100;
        RegionYPercent = Math.Min(_selectionStart.Y, _selectionEnd.Y) / _canvas.ActualHeight * 100;
        RegionWidthPercent = width / _canvas.ActualWidth * 100;
        RegionHeightPercent = height / _canvas.ActualHeight * 100;
        DialogResult = true;
    }
}
