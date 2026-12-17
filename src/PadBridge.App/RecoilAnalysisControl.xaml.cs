using System.Collections.ObjectModel;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Win32;
using PadBridge.Core.Mapping;

namespace PadBridge.App;

public partial class RecoilAnalysisControl : UserControl
{
    private const int MaximumPoints = 128;
    private const long MaximumStepDurationMilliseconds = 60_000;
    private readonly DispatcherTimer _elapsedTimer = new() { Interval = TimeSpan.FromMilliseconds(20) };
    private static readonly (GamepadTarget Target, string Label)[] AvailableGamepadButtons =
    [
        (GamepadTarget.ButtonA, "A"),
        (GamepadTarget.ButtonB, "B"),
        (GamepadTarget.ButtonX, "X"),
        (GamepadTarget.ButtonY, "Y"),
        (GamepadTarget.LeftShoulder, "LB"),
        (GamepadTarget.RightShoulder, "RB"),
        (GamepadTarget.LeftTrigger, "LT"),
        (GamepadTarget.RightTrigger, "RT"),
        (GamepadTarget.LeftThumb, "L3"),
        (GamepadTarget.RightThumb, "R3"),
        (GamepadTarget.Start, "Start"),
        (GamepadTarget.Back, "Back"),
        (GamepadTarget.DpadUp, "十字キー 上"),
        (GamepadTarget.DpadDown, "十字キー 下"),
        (GamepadTarget.DpadLeft, "十字キー 左"),
        (GamepadTarget.DpadRight, "十字キー 右")
    ];
    private BitmapSource? _annotationBitmap;
    private string _imagePath = string.Empty;
    private string _videoPath = string.Empty;
    private bool _videoReady;
    private bool _videoPlaying;
    private bool _updatingTimeline;
    private TimeSpan _millisecondsOffset;
    private TimeSpan _lastRecordedVideoPosition;
    private int _nextPointToRecord;
    private FullscreenMedia _fullscreenMedia;
    private bool _loadingSettings = true;
    private RightStickSequenceControl? _sequenceControl;

    public RecoilAnalysisControl()
    {
        InitializeComponent();
        DataContext = this;
        foreach (var (target, label) in AvailableGamepadButtons)
        {
            SequenceTriggerSelector.Items.Add(new ComboBoxItem { Content = label, Tag = target.ToString() });
        }
        SequenceTriggerSelector.SelectedIndex = 0;
        UpdateVideoSpeed();
        UpdateVideoZoom();
        _loadingSettings = false;
        Points.CollectionChanged += (_, _) =>
        {
            _nextPointToRecord = Math.Min(_nextPointToRecord, Math.Max(0, Points.Count - 1));
            UpdatePointIndices();
            RenderAnnotations();
            UpdateRecordMillisecondsButtons();
            RaiseSettingsChanged();
        };
        _elapsedTimer.Tick += OnElapsedTimerTick;
    }

    public ObservableCollection<RecoilAnalysisPointSettings> Points { get; } = new();
    public event EventHandler? SettingsChanged;

    public void ConfigureSequenceImport(RightStickSequenceControl sequenceControl) =>
        _sequenceControl = sequenceControl;

    public void StopMediaPlayback()
    {
        PauseVideo();
        RecoilVideo.Stop();
        RecoilVideo.Source = null;
        _videoReady = false;
        _videoPlaying = false;
    }

    internal void LoadSettings(PadBridgeAppSettings settings)
    {
        _loadingSettings = true;
        try
        {
            _nextPointToRecord = 0;
            Points.Clear();
            foreach (var point in (settings.RecoilAnalysisPoints ?? new()).Take(MaximumPoints))
            {
                if (!double.IsFinite(point.X) || point.X is < 0 or > 100 ||
                    !double.IsFinite(point.Y) || point.Y is < 0 or > 100 ||
                    point.TimeMilliseconds < 0 ||
                    !float.IsFinite(point.StrengthPercent))
                {
                    continue;
                }

                Points.Add(new RecoilAnalysisPointSettings
                {
                    X = point.X,
                    Y = point.Y,
                    TimeMilliseconds = point.TimeMilliseconds,
                    StrengthPercent = Math.Clamp(point.StrengthPercent, 0, 100)
                });
            }

            _imagePath = settings.RecoilAnalysisImagePath ?? string.Empty;
            _videoPath = settings.RecoilAnalysisVideoPath ?? string.Empty;
            var button = AvailableGamepadButtons.Any(item =>
                item.Target.ToString() == settings.RecoilAnalysisTriggerButton)
                ? settings.RecoilAnalysisTriggerButton
                : GamepadTarget.ButtonA.ToString();
            SequenceTriggerSelector.SelectedValue = button;
            VideoSpeedSlider.Value = double.IsFinite(settings.RecoilAnalysisVideoSpeed)
                ? Math.Clamp(settings.RecoilAnalysisVideoSpeed, 0.05, 1)
                : 1;
            VideoZoomSlider.Value = double.IsFinite(settings.RecoilAnalysisVideoZoom)
                ? Math.Clamp(settings.RecoilAnalysisVideoZoom, 1, 3)
                : 1;
            UpdateVideoSpeed();
            UpdateVideoZoom();
            if (!string.IsNullOrWhiteSpace(_imagePath) && File.Exists(_imagePath))
            {
                try
                {
                    LoadImage(_imagePath);
                }
                catch (Exception ex)
                {
                    _imagePath = string.Empty;
                    _annotationBitmap = null;
                    AnnotationImage.Source = null;
                    ImagePlaceholder.Visibility = Visibility.Visible;
                    AnalysisStatusText.Text = $"保存済みの画像を読み込めませんでした。画像を選び直してください: {ex.Message}";
                }
            }

            if (!string.IsNullOrWhiteSpace(_videoPath) && File.Exists(_videoPath))
            {
                try
                {
                    LoadVideo(_videoPath);
                }
                catch (Exception ex)
                {
                    _videoPath = string.Empty;
                    VideoPlaceholder.Text = $"保存済みの動画を読み込めませんでした。動画を選び直してください: {ex.Message}";
                    VideoPlaceholder.Visibility = Visibility.Visible;
                    AnalysisStatusText.Text = VideoPlaceholder.Text;
                }
            }

            UpdatePointIndices();
            RenderAnnotations();
        }
        finally
        {
            _loadingSettings = false;
        }
    }

    internal void SaveSettingsTo(PadBridgeAppSettings settings)
    {
        settings.RecoilAnalysisImagePath = _imagePath;
        settings.RecoilAnalysisVideoPath = _videoPath;
        settings.RecoilAnalysisTriggerButton = SelectedSequenceTrigger.ToString();
        settings.RecoilAnalysisVideoSpeed = Math.Clamp(VideoSpeedSlider.Value, 0.05, 1);
        settings.RecoilAnalysisVideoZoom = Math.Clamp(VideoZoomSlider.Value, 1, 3);
        settings.RecoilAnalysisPoints = Points
            .Take(MaximumPoints)
            .Select(point => new RecoilAnalysisPointSettings
            {
                X = Math.Clamp(double.IsFinite(point.X) ? point.X : 0, 0, 100),
                Y = Math.Clamp(double.IsFinite(point.Y) ? point.Y : 0, 0, 100),
                TimeMilliseconds = Math.Max(0, point.TimeMilliseconds),
                StrengthPercent = Math.Clamp(float.IsFinite(point.StrengthPercent) ? point.StrengthPercent : 50, 0, 100)
            })
            .ToList();
    }

    private void OnOpenImageClick(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFileDialog
        {
            Title = "点を置く画像を選択",
            Filter = "画像ファイル (*.png;*.jpg;*.jpeg;*.bmp)|*.png;*.jpg;*.jpeg;*.bmp",
            CheckFileExists = true,
            Multiselect = false
        };
        if (dialog.ShowDialog() == true)
        {
            try
            {
                LoadImage(dialog.FileName);
                _imagePath = dialog.FileName;
                RaiseSettingsChanged();
                AnalysisStatusText.Text = "画像を読み込みました。点の記録には画像を順番にクリックしてください。";
            }
            catch (Exception ex)
            {
                AnalysisStatusText.Text = $"画像を読み込めませんでした: {ex.Message}";
            }
        }
    }

    private void OnOpenVideoClick(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFileDialog
        {
            Title = "時間を確認する動画を選択",
            Filter = "動画ファイル (*.mp4;*.wmv;*.avi;*.mov;*.mkv)|*.mp4;*.wmv;*.avi;*.mov;*.mkv|すべてのファイル (*.*)|*.*",
            CheckFileExists = true,
            Multiselect = false
        };
        if (dialog.ShowDialog() == true)
        {
            try
            {
                PauseVideo();
                LoadVideo(dialog.FileName);
                _videoPath = dialog.FileName;
                UpdateElapsedDisplay();
                RaiseSettingsChanged();
                AnalysisStatusText.Text = "動画を読み込みました。再生し、軌跡の各点が見えた時間で画像をクリックしてください。";
            }
            catch (Exception ex)
            {
                AnalysisStatusText.Text = $"動画を読み込めませんでした: {ex.Message}";
            }
        }
    }

    private void LoadImage(string path)
    {
        if (new FileInfo(path).Length > 25 * 1024 * 1024)
        {
            throw new InvalidDataException("画像ファイルは25 MB以下を選択してください。");
        }

        using var stream = File.OpenRead(path);
        var bitmap = new BitmapImage();
        bitmap.BeginInit();
        bitmap.CacheOption = BitmapCacheOption.OnLoad;
        bitmap.DecodePixelWidth = 2048;
        bitmap.StreamSource = stream;
        bitmap.EndInit();
        if ((long)bitmap.PixelWidth * bitmap.PixelHeight > 30_000_000)
        {
            throw new InvalidDataException("画像の解像度が大きすぎます。");
        }

        bitmap.Freeze();
        _annotationBitmap = bitmap;
        AnnotationImage.Source = bitmap;
        ImagePlaceholder.Visibility = Visibility.Collapsed;
        RenderAnnotations();
    }

    private void LoadVideo(string path)
    {
        _videoReady = false;
        _millisecondsOffset = TimeSpan.Zero;
        _lastRecordedVideoPosition = TimeSpan.Zero;
        VideoTimelineSlider.IsEnabled = false;
        VideoCurrentTimeText.Text = FormatVideoTime(TimeSpan.Zero);
        VideoDurationText.Text = FormatVideoTime(TimeSpan.Zero);
        _updatingTimeline = true;
        VideoTimelineSlider.Value = 0;
        VideoTimelineSlider.Maximum = 0;
        _updatingTimeline = false;
        RecoilVideo.Stop();
        RecoilVideo.Source = new Uri(System.IO.Path.GetFullPath(path), UriKind.Absolute);
        VideoPlaceholder.Visibility = Visibility.Visible;
        PlayPauseButton.Content = "再生";
        VideoPlaceholder.Text = "動画を読み込み中…";
    }

    private void OnVideoMediaOpened(object sender, RoutedEventArgs e)
    {
        _videoReady = true;
        var duration = RecoilVideo.NaturalDuration.HasTimeSpan
            ? RecoilVideo.NaturalDuration.TimeSpan
            : TimeSpan.Zero;
        _updatingTimeline = true;
        VideoTimelineSlider.Minimum = 0;
        VideoTimelineSlider.Maximum = Math.Max(1, duration.TotalMilliseconds);
        VideoTimelineSlider.Value = 0;
        VideoTimelineSlider.IsEnabled = duration > TimeSpan.Zero;
        VideoCurrentTimeText.Text = FormatVideoTime(TimeSpan.Zero);
        VideoDurationText.Text = FormatVideoTime(duration);
        _updatingTimeline = false;
        UpdateVideoSpeed();
        VideoPlaceholder.Visibility = Visibility.Collapsed;
        PlayPauseButton.Content = "再生";
        UpdateRecordMillisecondsButtons();
    }

    private void OnVideoMediaEnded(object sender, RoutedEventArgs e) => PauseVideo();

    private void OnVideoMediaFailed(object sender, ExceptionRoutedEventArgs e)
    {
        _videoReady = false;
        PauseVideo();
        VideoPlaceholder.Text = "動画を再生できません。Windowsで再生できる形式か確認してください。";
        VideoPlaceholder.Visibility = Visibility.Visible;
        AnalysisStatusText.Text = $"動画を再生できませんでした: {e.ErrorException?.Message ?? "ファイルまたはコーデックを確認してください。"}";
    }

    private void OnPlayPauseClick(object sender, RoutedEventArgs e)
    {
        if (!_videoReady || RecoilVideo.Source is null)
        {
            AnalysisStatusText.Text = "先に動画を読み込んでください。";
            return;
        }

        try
        {
            if (_videoPlaying)
            {
                PauseVideo();
                return;
            }

            if (RecoilVideo.NaturalDuration.HasTimeSpan &&
                RecoilVideo.Position >= RecoilVideo.NaturalDuration.TimeSpan)
            {
                RecoilVideo.Position = TimeSpan.Zero;
                UpdateElapsedDisplay();
            }

            RecoilVideo.Play();
            _videoPlaying = true;
            _elapsedTimer.Start();
            PlayPauseButton.Content = "一時停止";
            FullscreenPlayPauseButton.Content = "一時停止";
            AnalysisStatusText.Text = "動画を再生中です。停止すると経過msが止まります。msリセットは動画位置を変えず、現在位置を0msにします。";
        }
        catch (Exception ex)
        {
            AnalysisStatusText.Text = $"動画を再生できませんでした: {ex.Message}";
        }
    }

    private void OnPauseClick(object sender, RoutedEventArgs e) => PauseVideo();

    private void OnVideoSpeedChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        UpdateVideoSpeed();
        if (!_loadingSettings)
        {
            RaiseSettingsChanged();
        }
    }

    private void UpdateVideoSpeed()
    {
        if (VideoSpeedSlider is null)
        {
            return;
        }

        var speed = Math.Clamp(VideoSpeedSlider.Value, 0.05, 1);
        if (VideoSpeedText is not null)
        {
            VideoSpeedText.Text = $"{speed:0.00}x";
        }

        if (_videoReady)
        {
            try
            {
                RecoilVideo.SpeedRatio = speed;
                if (AnalysisStatusText is not null)
                {
                    AnalysisStatusText.Text = speed < 1
                        ? $"スロー再生中（{speed:0.00}x）。経過msは動画の再生位置で計測します。"
                        : "通常速度で再生します。動画のズームは右側のスライダーで調整できます。";
                }
            }
            catch (InvalidOperationException ex)
            {
                AnalysisStatusText.Text = $"この動画形式では速度変更を利用できません: {ex.Message}";
            }
            catch (NotSupportedException ex)
            {
                AnalysisStatusText.Text = $"この動画形式では速度変更を利用できません: {ex.Message}";
            }
        }
    }

    private void OnVideoZoomChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        UpdateVideoZoom();
        if (!_loadingSettings)
        {
            RaiseSettingsChanged();
        }
    }

    private void UpdateVideoZoom()
    {
        if (VideoZoomSlider is null)
        {
            return;
        }

        var zoom = Math.Clamp(VideoZoomSlider.Value, 1, 3);
        if (VideoZoomTransform is not null)
        {
            VideoZoomTransform.ScaleX = zoom;
            VideoZoomTransform.ScaleY = zoom;
        }

        if (VideoZoomText is not null)
        {
            VideoZoomText.Text = $"{zoom:0.0}x";
        }
    }

    private void PauseVideo()
    {
        _videoPlaying = false;
        _elapsedTimer.Stop();
        try
        {
            RecoilVideo.Pause();
        }
        catch (InvalidOperationException)
        {
            RecoilVideo.Stop();
        }

        if (PlayPauseButton is not null)
        {
            PlayPauseButton.Content = "再生";
        }

        if (FullscreenPlayPauseButton is not null)
        {
            FullscreenPlayPauseButton.Content = "再生";
        }

        UpdateElapsedDisplay();
    }

    private void OnResetMillisecondsClick(object sender, RoutedEventArgs e)
    {
        if (_videoReady)
        {
            _millisecondsOffset = RecoilVideo.Position;
            _lastRecordedVideoPosition = RecoilVideo.Position;
        }

        UpdateElapsedDisplay();
        AnalysisStatusText.Text = "経過msを0にリセットしました。動画の再生位置と再生状態はそのままです。";
    }

    private void OnRecordMillisecondsClick(object sender, RoutedEventArgs e)
    {
        if (!_videoReady)
        {
            AnalysisStatusText.Text = "msを記録するには、先に動画を読み込んでください。";
            return;
        }

        var movementCount = Math.Max(0, Points.Count - 1);
        if (_nextPointToRecord >= movementCount)
        {
            AnalysisStatusText.Text = Points.Count == 0
                ? "記録する点がありません。先に画像をクリックして点を2個以上追加してください。"
                : Points.Count < 2
                    ? "移動時間を記録するには、開始点と次の点の2個以上が必要です。"
                    : "すべての点間の移動時間を記録済みです。最後の点から先への移動はありません。";
            return;
        }

        var videoPosition = RecoilVideo.Position;
        var movementDuration = videoPosition - _lastRecordedVideoPosition;
        if (movementDuration < TimeSpan.Zero)
        {
            AnalysisStatusText.Text = "前回の記録位置より動画が前に戻っています。msをリセットしてから記録してください。";
            return;
        }

        var movementMilliseconds = (long)movementDuration.TotalMilliseconds;
        if (movementMilliseconds > MaximumStepDurationMilliseconds)
        {
            AnalysisStatusText.Text = "1回の移動時間が60秒を超えています。60秒以内に動画を区切って記録してください。";
            return;
        }

        var point = Points[_nextPointToRecord];
        point.TimeMilliseconds = movementMilliseconds;
        _lastRecordedVideoPosition = videoPosition;
        _nextPointToRecord++;
        PointsGrid.Items.Refresh();
        UpdateRecordMillisecondsButtons();
        RaiseSettingsChanged();
        AnalysisStatusText.Text = _nextPointToRecord < movementCount
            ? $"点{point.Index}から点{Points[_nextPointToRecord].Index}への移動時間{point.TimeMilliseconds} msを記録しました。次の移動時間を記録します。"
            : $"点{point.Index}から点{Points[_nextPointToRecord].Index}への移動時間{point.TimeMilliseconds} msを記録しました。すべての移動時間を記録しました。";
    }

    private void UpdateRecordMillisecondsButtons()
    {
        if (RecordMillisecondsButton is null || FullscreenRecordMillisecondsButton is null)
        {
            return;
        }

        var canRecord = _videoReady && Points.Count >= 2 && _nextPointToRecord < Points.Count - 1;
        RecordMillisecondsButton.IsEnabled = canRecord;
        FullscreenRecordMillisecondsButton.IsEnabled = canRecord;
    }

    private void OnCopyMillisecondsClick(object sender, RoutedEventArgs e)
    {
        try
        {
            Clipboard.SetText(CurrentMilliseconds.ToString(System.Globalization.CultureInfo.InvariantCulture));
            AnalysisStatusText.Text = $"現在の経過ms（{CurrentMilliseconds}）をコピーしました。";
        }
        catch (Exception ex)
        {
            AnalysisStatusText.Text = $"msをコピーできませんでした: {ex.Message}";
        }
    }

    private long CurrentMilliseconds =>
        _videoReady ? Math.Max(0, (long)(RecoilVideo.Position - _millisecondsOffset).TotalMilliseconds) : 0;

    private void OnElapsedTimerTick(object? sender, EventArgs e)
    {
        UpdateElapsedDisplay();
        if (_videoReady && RecoilVideo.NaturalDuration.HasTimeSpan &&
            RecoilVideo.Position >= RecoilVideo.NaturalDuration.TimeSpan)
        {
            PauseVideo();
        }
    }

    private void UpdateElapsedDisplay()
    {
        if (ElapsedMillisecondsText is not null)
        {
            var text = $"{CurrentMilliseconds} ms";
            ElapsedMillisecondsText.Text = text;
            if (FullscreenMillisecondsText is not null)
            {
                FullscreenMillisecondsText.Text = text;
            }
        }

        if (VideoTimelineSlider is not null && _videoReady)
        {
            var position = RecoilVideo.Position;
            VideoCurrentTimeText.Text = FormatVideoTime(position);
            if (!VideoTimelineSlider.IsMouseCaptureWithin)
            {
                _updatingTimeline = true;
                VideoTimelineSlider.Value = Math.Clamp(position.TotalMilliseconds,
                    VideoTimelineSlider.Minimum, VideoTimelineSlider.Maximum);
                _updatingTimeline = false;
            }
        }
    }

    private void OnVideoTimelineChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (_updatingTimeline || !_videoReady || !RecoilVideo.NaturalDuration.HasTimeSpan)
        {
            return;
        }

        try
        {
            RecoilVideo.Position = TimeSpan.FromMilliseconds(Math.Clamp(
                VideoTimelineSlider.Value, 0, RecoilVideo.NaturalDuration.TimeSpan.TotalMilliseconds));
            VideoCurrentTimeText.Text = FormatVideoTime(RecoilVideo.Position);
            UpdateElapsedDisplay();
        }
        catch (InvalidOperationException ex)
        {
            AnalysisStatusText.Text = $"動画の再生位置を変更できませんでした: {ex.Message}";
        }
    }

    private void OnVideoPreviewMouseDown(object sender, MouseButtonEventArgs e)
    {
        if (VideoPreviewBorder.IsVisible)
        {
            VideoPreviewBorder.Focus();
        }
    }

    private void SeekVideoByKeyboard(KeyEventArgs e)
    {
        if (!_videoReady ||
            (!VideoPreviewBorder.IsKeyboardFocusWithin &&
             _fullscreenMedia is not (FullscreenMedia.Video or FullscreenMedia.Both)) ||
            (Keyboard.FocusedElement is TextBox))
        {
            return;
        }

        var seekMilliseconds = (Keyboard.Modifiers & ModifierKeys.Shift) != 0 ? 10 : 100;
        var offset = e.Key == Key.Left ? -seekMilliseconds : seekMilliseconds;
        var duration = RecoilVideo.NaturalDuration.HasTimeSpan
            ? RecoilVideo.NaturalDuration.TimeSpan
            : TimeSpan.Zero;
        var newPosition = TimeSpan.FromMilliseconds(Math.Clamp(
            (RecoilVideo.Position + TimeSpan.FromMilliseconds(offset)).TotalMilliseconds,
            0,
            duration.TotalMilliseconds));

        try
        {
            RecoilVideo.Position = newPosition;
            UpdateElapsedDisplay();
            e.Handled = true;
        }
        catch (InvalidOperationException ex)
        {
            AnalysisStatusText.Text = $"動画の再生位置を変更できませんでした: {ex.Message}";
        }
    }

    private static string FormatVideoTime(TimeSpan time) =>
        $"{(int)time.TotalMinutes}:{time.Seconds:00}.{time.Milliseconds:000}";

    private void OnImageFullscreenClick(object sender, RoutedEventArgs e) =>
        SetFullscreen(FullscreenMedia.Image);

    private void OnVideoFullscreenClick(object sender, RoutedEventArgs e) =>
        SetFullscreen(FullscreenMedia.Video);

    private void OnBothFullscreenClick(object sender, RoutedEventArgs e) =>
        SetFullscreen(FullscreenMedia.Both);

    private void OnExitFullscreenClick(object sender, RoutedEventArgs e) =>
        SetFullscreen(FullscreenMedia.None);

    private void SetFullscreen(FullscreenMedia media)
    {
        _fullscreenMedia = media;
        var isFullscreen = media != FullscreenMedia.None;
        HeaderPanel.Visibility = isFullscreen ? Visibility.Collapsed : Visibility.Visible;
        ActionPanel.Visibility = isFullscreen ? Visibility.Collapsed : Visibility.Visible;
        PointsGrid.Visibility = isFullscreen ? Visibility.Collapsed : Visibility.Visible;
        BottomPanel.Visibility = isFullscreen ? Visibility.Collapsed : Visibility.Visible;
        ImagePreviewBorder.Visibility = media == FullscreenMedia.Video ? Visibility.Collapsed : Visibility.Visible;
        VideoPreviewBorder.Visibility = media == FullscreenMedia.Image ? Visibility.Collapsed : Visibility.Visible;
        ImageFullscreenButton.Visibility = isFullscreen ? Visibility.Collapsed : Visibility.Visible;
        VideoFullscreenButton.Visibility = isFullscreen ? Visibility.Collapsed : Visibility.Visible;
        FullscreenToolbar.Visibility = media is FullscreenMedia.Video or FullscreenMedia.Both
            ? Visibility.Visible
            : Visibility.Collapsed;
        Grid.SetColumn(ImagePreviewBorder, 0);
        Grid.SetColumn(VideoPreviewBorder, media == FullscreenMedia.Video ? 0 : 1);
        Grid.SetColumnSpan(ImagePreviewBorder, media == FullscreenMedia.Image ? 2 : 1);
        Grid.SetColumnSpan(VideoPreviewBorder, media == FullscreenMedia.Video ? 2 : 1);
        ImagePreviewBorder.Margin = media is FullscreenMedia.Image or FullscreenMedia.Video
            ? new Thickness(0)
            : new Thickness(0, 0, 6, 0);
        VideoPreviewBorder.Margin = media is FullscreenMedia.Image or FullscreenMedia.Video
            ? new Thickness(0)
            : new Thickness(6, 0, 0, 0);
        Grid.SetRowSpan(MediaDisplayGrid, isFullscreen ? RootLayout.RowDefinitions.Count : 1);
        RootLayout.Margin = isFullscreen ? new Thickness(0) : new Thickness(16);
        RootLayout.RowDefinitions[0].Height = isFullscreen ? new GridLength(0) : GridLength.Auto;
        RootLayout.RowDefinitions[1].Height = isFullscreen ? new GridLength(1, GridUnitType.Star) : new GridLength(340);
        RootLayout.RowDefinitions[2].Height = isFullscreen ? new GridLength(0) : GridLength.Auto;
        RootLayout.RowDefinitions[3].Height = isFullscreen ? new GridLength(0) : new GridLength(1, GridUnitType.Star);
        RootLayout.RowDefinitions[4].Height = isFullscreen ? new GridLength(0) : GridLength.Auto;
        UpdateElapsedDisplay();
        if (isFullscreen)
        {
            FullscreenPlayPauseButton.Content = _videoPlaying ? "一時停止" : "再生";
            RootLayout.Focus();
        }
    }

    private void OnPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (_fullscreenMedia != FullscreenMedia.None && e.Key == Key.Escape)
        {
            SetFullscreen(FullscreenMedia.None);
            e.Handled = true;
            return;
        }

        if (e.Key is Key.Left or Key.Right)
        {
            SeekVideoByKeyboard(e);
        }
    }

    private enum FullscreenMedia
    {
        None,
        Image,
        Video,
        Both
    }

    private void OnAnnotationCanvasMouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (_annotationBitmap is null)
        {
            AnalysisStatusText.Text = "先に点を置く画像を読み込んでください。";
            return;
        }

        if (Points.Count >= MaximumPoints)
        {
            AnalysisStatusText.Text = $"記録できる点は最大{MaximumPoints}個です。";
            return;
        }

        var content = GetImageContentRect();
        var position = e.GetPosition(AnnotationCanvas);
        if (content.Width <= 0 || content.Height <= 0 ||
            position.X < content.Left || position.X > content.Right ||
            position.Y < content.Top || position.Y > content.Bottom)
        {
            return;
        }

        Points.Add(new RecoilAnalysisPointSettings
        {
            X = Math.Clamp((position.X - content.Left) / content.Width * 100, 0, 100),
            Y = Math.Clamp((position.Y - content.Top) / content.Height * 100, 0, 100),
            TimeMilliseconds = 0,
            StrengthPercent = 50f
        });
        PointsGrid.SelectedItem = Points[^1];
        PointsGrid.ScrollIntoView(Points[^1]);
        AnalysisStatusText.Text = $"点{Points.Count}を追加しました。動画を再生し、「msを記録」でこの点の移動時間を記録してください。";
        e.Handled = true;
    }

    private void OnAnnotationCanvasSizeChanged(object sender, SizeChangedEventArgs e) => RenderAnnotations();

    private Rect GetImageContentRect()
    {
        if (_annotationBitmap is null || AnnotationCanvas.ActualWidth <= 0 || AnnotationCanvas.ActualHeight <= 0)
        {
            return Rect.Empty;
        }

        var scale = Math.Min(
            AnnotationCanvas.ActualWidth / _annotationBitmap.PixelWidth,
            AnnotationCanvas.ActualHeight / _annotationBitmap.PixelHeight);
        var width = _annotationBitmap.PixelWidth * scale;
        var height = _annotationBitmap.PixelHeight * scale;
        return new Rect(
            (AnnotationCanvas.ActualWidth - width) / 2,
            (AnnotationCanvas.ActualHeight - height) / 2,
            width,
            height);
    }

    private void RenderAnnotations()
    {
        if (AnnotationCanvas is null)
        {
            return;
        }

        AnnotationCanvas.Children.Clear();
        if (_annotationBitmap is null || AnnotationCanvas.ActualWidth <= 0 || AnnotationCanvas.ActualHeight <= 0)
        {
            return;
        }

        var content = GetImageContentRect();
        Point? previous = null;
        foreach (var point in Points)
        {
            var location = new Point(
                content.Left + content.Width * Math.Clamp(point.X / 100, 0, 1),
                content.Top + content.Height * Math.Clamp(point.Y / 100, 0, 1));
            if (previous is Point previousLocation)
            {
                AnnotationCanvas.Children.Add(new Line
                {
                    X1 = previousLocation.X,
                    Y1 = previousLocation.Y,
                    X2 = location.X,
                    Y2 = location.Y,
                    Stroke = Brushes.DeepSkyBlue,
                    StrokeThickness = 2,
                    IsHitTestVisible = false
                });
            }

            const double dotSize = 7;
            var dot = new Ellipse
            {
                Width = dotSize,
                Height = dotSize,
                Fill = Brushes.Orange,
                Stroke = Brushes.White,
                StrokeThickness = 1,
                IsHitTestVisible = false,
                ToolTip = point.Index < Points.Count
                    ? $"点{point.Index}から点{point.Index + 1}への移動時間: {point.TimeMilliseconds} ms"
                    : $"点{point.Index}: 終点"
            };
            Canvas.SetLeft(dot, location.X - dotSize / 2);
            Canvas.SetTop(dot, location.Y - dotSize / 2);
            AnnotationCanvas.Children.Add(dot);
            previous = location;
        }
    }

    private void OnClearPointsClick(object sender, RoutedEventArgs e)
    {
        Points.Clear();
        AnalysisStatusText.Text = "記録した点をすべて削除しました。";
    }

    private void OnRemovePointClick(object sender, RoutedEventArgs e)
    {
        if (PointsGrid.SelectedItem is RecoilAnalysisPointSettings point)
        {
            Points.Remove(point);
            AnalysisStatusText.Text = "選択した点を削除しました。";
        }
    }

    private void OnPointCellEditEnding(object? sender, DataGridCellEditEndingEventArgs e) =>
        _ = Dispatcher.BeginInvoke(ValidatePointsAndRaiseSettingsChanged, DispatcherPriority.Background);

    private void OnPointRowEditEnding(object? sender, DataGridRowEditEndingEventArgs e) =>
        _ = Dispatcher.BeginInvoke(ValidatePointsAndRaiseSettingsChanged, DispatcherPriority.Background);

    private void ValidatePointsAndRaiseSettingsChanged()
    {
        foreach (var point in Points)
        {
            if (!double.IsFinite(point.X) || point.X is < 0 or > 100 ||
                !double.IsFinite(point.Y) || point.Y is < 0 or > 100 ||
                point.TimeMilliseconds < 0 ||
                !float.IsFinite(point.StrengthPercent) || point.StrengthPercent is < 0 or > 100)
            {
                AnalysisStatusText.Text = "点の座標は0～100%、時間は0ms以上、出力率は0～100%にしてください。";
                return;
            }
        }

        RenderAnnotations();
        RaiseSettingsChanged();
    }

    private void OnCopyPointsClick(object sender, RoutedEventArgs e)
    {
        var lines = new List<string> { "Point\tXPercent\tYPercent\tTimeMilliseconds\tStrengthPercent" };
        lines.AddRange(Points.Select(point => string.Join('\t',
            point.Index,
            point.X.ToString("F2", System.Globalization.CultureInfo.InvariantCulture),
            point.Y.ToString("F2", System.Globalization.CultureInfo.InvariantCulture),
            point.TimeMilliseconds,
            point.StrengthPercent.ToString("F0", System.Globalization.CultureInfo.InvariantCulture))));
        CopyTextToClipboard(string.Join(Environment.NewLine, lines), "点データをコピーしました。");
    }

    private void OnCopyCompensationClick(object sender, RoutedEventArgs e)
    {
        if (!TryBuildCompensationSteps(out var steps))
        {
            return;
        }

        var lines = new List<string> { "Direction\tDurationSeconds\tStrengthPercent" };
        lines.AddRange(steps.Select(step => string.Join('\t',
            step.Direction,
            step.DurationSeconds.ToString("F3", System.Globalization.CultureInfo.InvariantCulture),
            step.StrengthPercent.ToString("F0", System.Globalization.CultureInfo.InvariantCulture))));
        CopyTextToClipboard(string.Join(Environment.NewLine, lines), "打ち消し用シーケンスをコピーしました。");
    }

    private void OnSendToSequenceClick(object sender, RoutedEventArgs e)
    {
        if (_sequenceControl is null)
        {
            AnalysisStatusText.Text = "右スティックシーケンス画面へ接続できません。アプリを再起動してください。";
            return;
        }

        if (!TryBuildCompensationSteps(out var steps))
        {
            return;
        }

        _sequenceControl.ImportSteps(steps, SelectedSequenceTrigger);
        AnalysisStatusText.Text = $"{steps.Count}ステップを移動時間付きで右スティックシーケンスに送りました。再生トリガーは{SelectedTriggerLabel}のホールドに設定しました。時間と出力率はシーケンス画面で調整できます。";
    }

    private GamepadTarget SelectedSequenceTrigger =>
        Enum.TryParse<GamepadTarget>(
            (SequenceTriggerSelector.SelectedItem as ComboBoxItem)?.Tag?.ToString(),
            out var button)
            ? button
            : GamepadTarget.ButtonA;

    private string SelectedTriggerLabel =>
        (SequenceTriggerSelector.SelectedItem as ComboBoxItem)?.Content?.ToString() ?? "A";

    private void OnSequenceTriggerChanged(object sender, SelectionChangedEventArgs e)
    {
        if (!_loadingSettings)
        {
            RaiseSettingsChanged();
        }
    }

    private bool TryBuildCompensationSteps(out List<RightStickSequenceStepSettings> steps)
    {
        steps = [];
        if (Points.Count < 2)
        {
            AnalysisStatusText.Text = "打ち消しシーケンスには、順番に記録した点が2個以上必要です。";
            return false;
        }

        if (_annotationBitmap is null)
        {
            AnalysisStatusText.Text = "点の距離を正しく計算するため、点を付けた画像を読み込んでください。";
            return false;
        }

        for (var index = 0; index < Points.Count - 1; index++)
        {
            var previous = Points[index];
            var current = Points[index + 1];
            var durationMilliseconds = previous.TimeMilliseconds;

            if (durationMilliseconds > MaximumStepDurationMilliseconds)
            {
                AnalysisStatusText.Text = $"点{index + 1}から点{index + 2}への移動時間が60秒を超えています。右スティックシーケンスの1ステップ上限は60秒です。";
                return false;
            }

            var recoilX = (current.X - previous.X) * _annotationBitmap.PixelWidth;
            var recoilY = (current.Y - previous.Y) * _annotationBitmap.PixelHeight;
            var compensationX = -recoilX;
            var compensationY = recoilY;
            var hasMovement = Math.Abs(compensationX) >= 0.01 || Math.Abs(compensationY) >= 0.01;

            steps.Add(new RightStickSequenceStepSettings
            {
                Direction = hasMovement ? DirectionFromVector(compensationX, compensationY) : "Up",
                DurationSeconds = Math.Clamp(durationMilliseconds / 1000d, 0.01, 60),
                StrengthPercent = hasMovement ? Math.Clamp(current.StrengthPercent, 0, 100) : 0,
                HorizontalStrengthPercent = hasMovement ? Math.Clamp(current.StrengthPercent, 0, 100) : 0,
                VerticalStrengthPercent = hasMovement ? Math.Clamp(current.StrengthPercent, 0, 100) : 0
            });
        }

        if (steps.Count == 0)
        {
            AnalysisStatusText.Text = "点の位置がすべて同じため、打ち消し方向を作成できません。";
            return false;
        }

        return true;
    }

    private static string DirectionFromVector(double x, double y)
    {
        const double threshold = 0.01;
        var horizontal = Math.Abs(x) < threshold ? 0 : Math.Sign(x);
        var vertical = Math.Abs(y) < threshold ? 0 : Math.Sign(y);
        return (horizontal, vertical) switch
        {
            (0, 1) => "Up",
            (0, -1) => "Down",
            (-1, 0) => "Left",
            (1, 0) => "Right",
            (-1, 1) => "UpLeft",
            (1, 1) => "UpRight",
            (-1, -1) => "DownLeft",
            (1, -1) => "DownRight",
            _ => "DownRight"
        };
    }

    private void CopyTextToClipboard(string text, string successMessage)
    {
        try
        {
            Clipboard.SetText(text);
            AnalysisStatusText.Text = successMessage;
        }
        catch (Exception ex)
        {
            AnalysisStatusText.Text = $"クリップボードへコピーできませんでした: {ex.Message}";
        }
    }

    private void UpdatePointIndices()
    {
        for (var index = 0; index < Points.Count; index++)
        {
            Points[index].Index = index + 1;
        }
    }

    private void RaiseSettingsChanged()
    {
        if (!_loadingSettings)
        {
            SettingsChanged?.Invoke(this, EventArgs.Empty);
        }
    }
}
