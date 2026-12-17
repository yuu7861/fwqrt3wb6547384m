using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage;

namespace PadBridge.App;

internal sealed class WeaponNameOcrService
{
    private const int PrimaryScreenWidthMetric = 0;
    private const int PrimaryScreenHeightMetric = 1;
    private readonly OcrEngine[] _engines;

    public WeaponNameOcrService()
    {
        var engines = new List<OcrEngine>();
        foreach (var languageTag in new[] { "ja-JP", "en-US" })
        {
            var engine = OcrEngine.TryCreateFromLanguage(new Language(languageTag));
            if (engine is not null)
            {
                engines.Add(engine);
            }
        }

        _engines = engines.ToArray();
    }

    public async Task<IReadOnlyList<string>> RecognizeScreenRegionAsync(Rectangle region)
    {
        if (_engines.Length == 0)
        {
            throw new InvalidOperationException(
                "Windows OCRを利用できません。日本語または英語のOCR言語機能をインストールしてください。");
        }

        using var capturedRegion = CaptureBitmap(region);
        var labelBounds = FindSelectedLabelBounds(capturedRegion);
        if (labelBounds is null)
        {
            return Array.Empty<string>();
        }

        var padding = 3;
        var cropBounds = Rectangle.FromLTRB(
            Math.Max(0, labelBounds.Value.Left - padding),
            Math.Max(0, labelBounds.Value.Top - padding),
            Math.Min(capturedRegion.Width, labelBounds.Value.Right + padding),
            Math.Min(capturedRegion.Height, labelBounds.Value.Bottom + padding));
        using var labelBitmap = capturedRegion.Clone(cropBounds, PixelFormat.Format32bppArgb);
        using var scaledLabelBitmap = new Bitmap(labelBitmap.Width * 3, labelBitmap.Height * 3, PixelFormat.Format32bppArgb);
        using (var graphics = Graphics.FromImage(scaledLabelBitmap))
        {
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.DrawImage(labelBitmap, new Rectangle(0, 0, scaledLabelBitmap.Width, scaledLabelBitmap.Height));
        }

        var imagePath = Path.Combine(Path.GetTempPath(), $"PadBridge-weapon-ocr-{Guid.NewGuid():N}.png");
        try
        {
            byte[] imageBytes;
            using (var imageStream = new MemoryStream())
            {
                scaledLabelBitmap.Save(imageStream, ImageFormat.Png);
                imageBytes = imageStream.ToArray();
            }

            await File.WriteAllBytesAsync(imagePath, imageBytes).ConfigureAwait(false);
            var file = await StorageFile.GetFileFromPathAsync(imagePath);
            using var stream = await file.OpenReadAsync();
            var decoder = await BitmapDecoder.CreateAsync(stream);
            using var bitmap = await decoder.GetSoftwareBitmapAsync();
            var recognizedTexts = new List<string>(_engines.Length);
            foreach (var engine in _engines)
            {
                var result = await engine.RecognizeAsync(bitmap);
                recognizedTexts.Add(result.Text);
            }

            return recognizedTexts;
        }
        finally
        {
            if (File.Exists(imagePath))
            {
                File.Delete(imagePath);
            }
        }
    }

    public static Rectangle GetPrimaryScreenRegion(
        double xPercent,
        double yPercent,
        double widthPercent,
        double heightPercent)
    {
        var screenWidth = GetSystemMetrics(PrimaryScreenWidthMetric);
        var screenHeight = GetSystemMetrics(PrimaryScreenHeightMetric);
        if (screenWidth <= 0 || screenHeight <= 0)
        {
            throw new InvalidOperationException("画面サイズを取得できません。");
        }

        var left = (int)Math.Round(screenWidth * xPercent / 100);
        var top = (int)Math.Round(screenHeight * yPercent / 100);
        var right = Math.Min(screenWidth, (int)Math.Round(screenWidth * (xPercent + widthPercent) / 100));
        var bottom = Math.Min(screenHeight, (int)Math.Round(screenHeight * (yPercent + heightPercent) / 100));
        return new Rectangle(left, top, Math.Max(right - left, 1), Math.Max(bottom - top, 1));
    }

    public static byte[] CapturePrimaryScreenPng()
    {
        var screenWidth = GetSystemMetrics(PrimaryScreenWidthMetric);
        var screenHeight = GetSystemMetrics(PrimaryScreenHeightMetric);
        if (screenWidth <= 0 || screenHeight <= 0)
        {
            throw new InvalidOperationException("画面サイズを取得できません。");
        }

        return CaptureRegion(new Rectangle(0, 0, screenWidth, screenHeight));
    }

    public static Color ReadPrimaryScreenPixel(double xPercent, double yPercent)
    {
        var screenWidth = GetSystemMetrics(PrimaryScreenWidthMetric);
        var screenHeight = GetSystemMetrics(PrimaryScreenHeightMetric);
        if (screenWidth <= 0 || screenHeight <= 0)
        {
            throw new InvalidOperationException("画面サイズを取得できません。");
        }

        var x = Math.Clamp((int)Math.Round(screenWidth * xPercent / 100), 0, screenWidth - 1);
        var y = Math.Clamp((int)Math.Round(screenHeight * yPercent / 100), 0, screenHeight - 1);
        using var bitmap = new Bitmap(1, 1, PixelFormat.Format32bppArgb);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.CopyFromScreen(x, y, 0, 0, new Size(1, 1), CopyPixelOperation.SourceCopy);
        }

        return bitmap.GetPixel(0, 0);
    }

    private static byte[] CaptureRegion(Rectangle region)
    {
        using var bitmap = CaptureBitmap(region);
        using var stream = new MemoryStream();
        bitmap.Save(stream, ImageFormat.Png);
        return stream.ToArray();
    }

    private static Bitmap CaptureBitmap(Rectangle region)
    {
        var bitmap = new Bitmap(region.Width, region.Height, PixelFormat.Format32bppArgb);
        using var graphics = Graphics.FromImage(bitmap);
        graphics.CopyFromScreen(
            region.Left,
            region.Top,
            0,
            0,
            region.Size,
            CopyPixelOperation.SourceCopy);
        return bitmap;
    }

    private static Rectangle? FindSelectedLabelBounds(Bitmap bitmap)
    {
        var width = bitmap.Width;
        var height = bitmap.Height;
        var data = bitmap.LockBits(
            new Rectangle(0, 0, width, height),
            ImageLockMode.ReadOnly,
            PixelFormat.Format32bppArgb);
        try
        {
            var stride = Math.Abs(data.Stride);
            var pixels = new byte[stride * height];
            Marshal.Copy(data.Scan0, pixels, 0, pixels.Length);
            var visited = new bool[width * height];
            var queue = new int[width * height];
            Rectangle? bestBounds = null;
            var bestArea = 0;

            for (var y = 0; y < height; y++)
            {
                for (var x = 0; x < width; x++)
                {
                    var startIndex = y * width + x;
                    if (visited[startIndex] || !IsBrightBackgroundPixel(pixels, stride, data.Stride, x, y))
                    {
                        continue;
                    }

                    var head = 0;
                    var tail = 0;
                    queue[tail++] = startIndex;
                    visited[startIndex] = true;
                    var left = x;
                    var right = x;
                    var top = y;
                    var bottom = y;

                    while (head < tail)
                    {
                        var index = queue[head++];
                        var pixelX = index % width;
                        var pixelY = index / width;
                        left = Math.Min(left, pixelX);
                        right = Math.Max(right, pixelX);
                        top = Math.Min(top, pixelY);
                        bottom = Math.Max(bottom, pixelY);

                        for (var neighborY = Math.Max(0, pixelY - 1); neighborY <= Math.Min(height - 1, pixelY + 1); neighborY++)
                        {
                            for (var neighborX = Math.Max(0, pixelX - 1); neighborX <= Math.Min(width - 1, pixelX + 1); neighborX++)
                            {
                                var neighborIndex = neighborY * width + neighborX;
                                if (visited[neighborIndex] ||
                                    !IsBrightBackgroundPixel(pixels, stride, data.Stride, neighborX, neighborY))
                                {
                                    continue;
                                }

                                visited[neighborIndex] = true;
                                queue[tail++] = neighborIndex;
                            }
                        }
                    }

                    var bounds = Rectangle.FromLTRB(left, top, right + 1, bottom + 1);
                    var boundsArea = bounds.Width * bounds.Height;
                    if (bounds.Width < 40 ||
                        bounds.Height < 8 ||
                        bounds.Width < bounds.Height * 2 ||
                        tail < 200 ||
                        tail < boundsArea * 0.3 ||
                        tail <= bestArea)
                    {
                        continue;
                    }

                    bestBounds = bounds;
                    bestArea = tail;
                }
            }

            return bestBounds;
        }
        finally
        {
            bitmap.UnlockBits(data);
        }
    }

    private static bool IsBrightBackgroundPixel(byte[] pixels, int stride, int signedStride, int x, int y)
    {
        var row = signedStride >= 0 ? y * stride : (pixels.Length / stride - 1 - y) * stride;
        var offset = row + x * 4;
        var blue = pixels[offset];
        var green = pixels[offset + 1];
        var red = pixels[offset + 2];
        return red >= 205 && green >= 205 && blue >= 205 &&
               Math.Max(red, Math.Max(green, blue)) - Math.Min(red, Math.Min(green, blue)) <= 45;
    }

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index);
}
