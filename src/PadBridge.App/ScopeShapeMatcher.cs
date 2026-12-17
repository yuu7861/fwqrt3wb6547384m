using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace PadBridge.App;

internal static class ScopeShapeMatcher
{
    private const int PrimaryScreenWidthMetric = 0;
    private const int PrimaryScreenHeightMetric = 1;
    private const int FeatureSize = 32;
    private const int FeatureLength = FeatureSize * FeatureSize;
    private const double MinimumConfidence = 0.82;
    private const double MinimumConfidenceGap = 0.06;

    public static byte[] CaptureTemplate(Rectangle region)
    {
        using var bitmap = CaptureRegion(region);
        return CreateFeature(bitmap);
    }

    public static RightStickScopeReductionProfileSettings? Match(
        Rectangle region,
        IEnumerable<RightStickScopeReductionProfileSettings> profiles,
        out double confidence,
        out bool ambiguous)
    {
        using var bitmap = CaptureRegion(region);
        var feature = CreateFeature(bitmap);
        var matches = profiles
            .Where(profile => profile.ShapeTemplateData is { Length: FeatureLength })
            .Select(profile => (Profile: profile, Score: Similarity(feature, profile.ShapeTemplateData)))
            .OrderByDescending(match => match.Score)
            .Take(2)
            .ToArray();

        confidence = matches.Length > 0 ? matches[0].Score : 0;
        ambiguous = matches.Length > 1 &&
                    matches[0].Score >= MinimumConfidence &&
                    matches[0].Score - matches[1].Score < MinimumConfidenceGap;
        return confidence >= MinimumConfidence && !ambiguous
            ? matches[0].Profile
            : null;
    }

    private static Bitmap CaptureRegion(Rectangle region)
    {
        if (region.Width is < 8 or > 256 || region.Height is < 8 or > 256)
        {
            throw new InvalidOperationException("スコープ表示の選択範囲は、幅・高さともに8～256ピクセルにしてください。");
        }

        var screenWidth = GetSystemMetrics(PrimaryScreenWidthMetric);
        var screenHeight = GetSystemMetrics(PrimaryScreenHeightMetric);
        if (screenWidth <= 0 || screenHeight <= 0)
        {
            throw new InvalidOperationException("プライマリ画面の範囲を取得できません。");
        }

        if (region.Left < 0 || region.Top < 0 ||
            region.Right > screenWidth || region.Bottom > screenHeight)
        {
            throw new InvalidOperationException("選択した範囲がプライマリ画面の外にあります。画面範囲を選び直してください。");
        }

        var bitmap = new Bitmap(region.Width, region.Height, PixelFormat.Format32bppArgb);
        try
        {
            using var graphics = Graphics.FromImage(bitmap);
            graphics.CopyFromScreen(region.Left, region.Top, 0, 0, region.Size, CopyPixelOperation.SourceCopy);
            return bitmap;
        }
        catch
        {
            bitmap.Dispose();
            throw;
        }
    }

    private static byte[] CreateFeature(Bitmap source)
    {
        using var normalized = new Bitmap(FeatureSize, FeatureSize, PixelFormat.Format32bppArgb);
        using (var graphics = Graphics.FromImage(normalized))
        {
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.DrawImage(source, new Rectangle(0, 0, FeatureSize, FeatureSize));
        }

        var gray = new byte[FeatureLength];
        var data = normalized.LockBits(
            new Rectangle(0, 0, FeatureSize, FeatureSize),
            ImageLockMode.ReadOnly,
            PixelFormat.Format32bppArgb);
        try
        {
            var row = new byte[Math.Abs(data.Stride)];
            for (var y = 0; y < FeatureSize; y++)
            {
                Marshal.Copy(IntPtr.Add(data.Scan0, y * data.Stride), row, 0, row.Length);
                for (var x = 0; x < FeatureSize; x++)
                {
                    var offset = x * 4;
                    gray[y * FeatureSize + x] = (byte)(
                        (row[offset + 2] * 299 + row[offset + 1] * 587 + row[offset] * 114) / 1000);
                }
            }
        }
        finally
        {
            normalized.UnlockBits(data);
        }

        var magnitude = new double[FeatureLength];
        var maximumMagnitude = 0d;
        for (var y = 1; y < FeatureSize - 1; y++)
        {
            for (var x = 1; x < FeatureSize - 1; x++)
            {
                var topLeft = gray[(y - 1) * FeatureSize + x - 1];
                var top = gray[(y - 1) * FeatureSize + x];
                var topRight = gray[(y - 1) * FeatureSize + x + 1];
                var left = gray[y * FeatureSize + x - 1];
                var right = gray[y * FeatureSize + x + 1];
                var bottomLeft = gray[(y + 1) * FeatureSize + x - 1];
                var bottom = gray[(y + 1) * FeatureSize + x];
                var bottomRight = gray[(y + 1) * FeatureSize + x + 1];
                var horizontal = -topLeft - 2 * left - bottomLeft + topRight + 2 * right + bottomRight;
                var vertical = -topLeft - 2 * top - topRight + bottomLeft + 2 * bottom + bottomRight;
                var value = Math.Sqrt(horizontal * horizontal + vertical * vertical);
                var index = y * FeatureSize + x;
                magnitude[index] = value;
                maximumMagnitude = Math.Max(maximumMagnitude, value);
            }
        }

        if (maximumMagnitude < 1)
        {
            throw new InvalidOperationException("選択範囲から輪郭を検出できません。スコープ表示を含む範囲を選んでください。");
        }

        var threshold = maximumMagnitude * 0.2;
        var feature = new byte[FeatureLength];
        for (var index = 0; index < magnitude.Length; index++)
        {
            feature[index] = magnitude[index] >= threshold ? (byte)1 : (byte)0;
        }

        if (feature.Count(value => value != 0) < 8)
        {
            throw new InvalidOperationException("輪郭が少なすぎるため形状を登録できません。スコープ表示を含めて範囲を選び直してください。");
        }

        return feature;
    }

    private static double Similarity(byte[] left, byte[] right)
    {
        var matchingEdges = 0;
        var leftEdges = 0;
        var rightEdges = 0;
        for (var index = 0; index < FeatureLength; index++)
        {
            if (left[index] != 0)
            {
                leftEdges++;
            }

            if (right[index] != 0)
            {
                rightEdges++;
            }

            if (left[index] != 0 && right[index] != 0)
            {
                matchingEdges++;
            }
        }

        var totalEdges = leftEdges + rightEdges;
        return totalEdges == 0 ? 0 : 2d * matchingEdges / totalEdges;
    }

    [DllImport("user32.dll")]
    private static extern int GetSystemMetrics(int index);
}
