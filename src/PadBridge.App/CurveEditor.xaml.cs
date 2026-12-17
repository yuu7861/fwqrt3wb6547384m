using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using PadBridge.Core.Mapping;

namespace PadBridge.App;

public partial class CurveEditor : UserControl
{
    private readonly List<CurvePoint> _points = [];
    private int _dragIndex = -1;

    public event EventHandler? CurveChanged;

    public CurveEditor()
    {
        InitializeComponent();
    }

    public void SetCurve(IEnumerable<CurvePoint>? curve)
    {
        _points.Clear();
        var source = curve?.Where(IsValidPoint).OrderBy(point => point.Input).ToList();
        if (source is null || source.Count < 2)
        {
            source = StickSettings.DefaultCurve();
        }

        _points.AddRange(source.Select(point => new CurvePoint
        {
            Input = Math.Clamp(point.Input, 0f, 1f),
            Output = Math.Clamp(point.Output, 0f, 1f)
        }));
        EnsureEndpoints();
        Redraw();
    }

    public List<CurvePoint> GetCurve() =>
        _points.OrderBy(point => point.Input)
            .Select(point => new CurvePoint { Input = point.Input, Output = point.Output })
            .ToList();

    private static bool IsValidPoint(CurvePoint point) =>
        float.IsFinite(point.Input) && float.IsFinite(point.Output);

    private void EnsureEndpoints()
    {
        if (_points.Count == 0 || _points[0].Input > 0.001f)
        {
            _points.Insert(0, new CurvePoint { Input = 0f, Output = 0f });
        }
        else
        {
            _points[0].Input = 0f;
        }

        var last = _points[^1];
        if (last.Input < 0.999f)
        {
            _points.Add(new CurvePoint { Input = 1f, Output = 1f });
        }
        else
        {
            last.Input = 1f;
            _points[^1] = last;
        }
    }

    private void OnCanvasSizeChanged(object sender, SizeChangedEventArgs e) => Redraw();

    private void Redraw()
    {
        if (!IsInitialized || GraphCanvas.ActualWidth <= 0 || GraphCanvas.ActualHeight <= 0) return;

        var width = GraphCanvas.ActualWidth;
        var height = GraphCanvas.ActualHeight;
        GridLine1.Points = new PointCollection { new(0, height), new(width, 0) };
        GridLine2.Points = new PointCollection { new(0, 0), new(width, height) };
        CurveLine.Points = new PointCollection(_points.Select(ToCanvasPoint));

        foreach (var child in GraphCanvas.Children.OfType<Ellipse>().ToList())
        {
            GraphCanvas.Children.Remove(child);
        }

        for (var i = 0; i < _points.Count; i++)
        {
            var point = new Ellipse
            {
                Width = 14,
                Height = 14,
                Fill = new SolidColorBrush(Color.FromRgb(0xFF, 0xB4, 0x5B)),
                Stroke = Brushes.White,
                StrokeThickness = 1,
                Tag = i,
                Cursor = Cursors.Hand
            };
            var canvasPoint = ToCanvasPoint(_points[i]);
            Canvas.SetLeft(point, canvasPoint.X - point.Width / 2);
            Canvas.SetTop(point, canvasPoint.Y - point.Height / 2);
            GraphCanvas.Children.Add(point);
        }
    }

    private Point ToCanvasPoint(CurvePoint point)
    {
        var width = Math.Max(1, GraphCanvas.ActualWidth);
        var height = Math.Max(1, GraphCanvas.ActualHeight);
        return new Point(point.Input * width, (1f - point.Output) * height);
    }

    private (float Input, float Output) FromCanvasPoint(Point point)
    {
        var width = Math.Max(1, GraphCanvas.ActualWidth);
        var height = Math.Max(1, GraphCanvas.ActualHeight);
        return ((float)Math.Clamp(point.X / width, 0, 1), (float)Math.Clamp(1 - point.Y / height, 0, 1));
    }

    private void OnCanvasMouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        var element = e.OriginalSource as DependencyObject;
        while (element is not null && element is not Ellipse)
        {
            element = VisualTreeHelper.GetParent(element);
        }

        if (element is Ellipse ellipse && ellipse.Tag is int index && index > 0 && index < _points.Count - 1)
        {
            _dragIndex = index;
            GraphCanvas.CaptureMouse();
            e.Handled = true;
        }
    }

    private void OnCanvasMouseMove(object sender, MouseEventArgs e)
    {
        if (_dragIndex < 0 || e.LeftButton != MouseButtonState.Pressed) return;

        var value = FromCanvasPoint(e.GetPosition(GraphCanvas));
        var previous = _points[_dragIndex - 1].Input + 0.005f;
        var next = _points[_dragIndex + 1].Input - 0.005f;
        _points[_dragIndex].Input = Math.Clamp(value.Input, previous, next);
        _points[_dragIndex].Output = value.Output;
        Redraw();
        CurveChanged?.Invoke(this, EventArgs.Empty);
    }

    private void OnCanvasMouseLeftButtonUp(object sender, MouseButtonEventArgs e)
    {
        if (_dragIndex < 0) return;
        _dragIndex = -1;
        GraphCanvas.ReleaseMouseCapture();
        e.Handled = true;
    }
}
