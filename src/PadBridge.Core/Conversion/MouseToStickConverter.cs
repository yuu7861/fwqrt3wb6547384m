using PadBridge.Core.Mapping;

namespace PadBridge.Core.Conversion;

/// <summary>
/// マウス移動量（ピクセル）を右スティック変位へ変換する。
/// そのフレームに受け取った相対移動量を右スティック変位へ変換する。
/// 入力の到着間隔には依存しないため、Raw Input がまとめて届いても加速しない。
///
/// 処理の流れ（すべて float）:
///   1) 1フレームのピクセル量をガード
///   2) MouseSensitivity をピクセル量に乗算
///   3) ソフトニー付きアンチデッドゾーン → 外周クリップ → 最終クランプ
/// </summary>
public sealed class MouseToStickConverter
{
    /// <summary>1フレームに反映する相対移動量の上限。</summary>
    private const float MaxPixelsPerFrame = 64f;

    /// <summary>
    /// MouseSensitivity = 1.0 のときの「1ピクセルあたりのスティック変位」。
    /// UI上限の感度 0.1 で約 10 ピクセルがフル傾きになる。
    /// </summary>
    private const float StickPerPixelAtUnitSensitivity = 1.0f;

    private const float MinSensitivity = 0.05f;
    private const float MaxSensitivity = 20f;

    private const float AntiDeadzoneKnee = 0.05f;
    private const float SnapToZero = 0.00001f;
    private const float MinDt = 0.0005f;
    private const float MaxDt = 0.050f;
    private const float ReleaseTau = 0.010f;

    private float _filteredX;
    private float _filteredY;

    public (float X, float Y) Update(float pixelDx, float pixelDy, float dtSeconds, MappingProfile profile, StickSettings? settings = null)
    {
        if (!float.IsFinite(pixelDx)) pixelDx = 0f;
        if (!float.IsFinite(pixelDy)) pixelDy = 0f;
        if (!float.IsFinite(dtSeconds)) dtSeconds = MinDt;
        var dt = Math.Clamp(dtSeconds, MinDt, MaxDt);
        pixelDx = Math.Clamp(pixelDx, -MaxPixelsPerFrame, MaxPixelsPerFrame);
        pixelDy = Math.Clamp(pixelDy, -MaxPixelsPerFrame, MaxPixelsPerFrame);

        float scale = GetSensitivityScale(profile, settings);
        float targetX = pixelDx * scale;
        float targetY = -pixelDy * scale;

        if (settings is not null)
        {
            if (settings.SwapAxes)
            {
                (targetX, targetY) = (targetY, targetX);
            }

            if (settings.InvertX) targetX = -targetX;
            if (settings.InvertY) targetY = -targetY;
        }

        float tau = pixelDx == 0f && pixelDy == 0f
            ? ReleaseTau
            : Math.Clamp(profile.MouseSmoothingSeconds, 0.001f, 0.12f);
        float alpha = 1f - MathF.Exp(-dt / tau);
        _filteredX += (targetX - _filteredX) * alpha;
        _filteredY += (targetY - _filteredY) * alpha;

        float nx = _filteredX;
        float ny = _filteredY;
        float mag = MathF.Sqrt(nx * nx + ny * ny);

        if (mag < SnapToZero)
        {
            _filteredX = 0f;
            _filteredY = 0f;
            return (0f, 0f);
        }

        float dirX = nx / mag;
        float dirY = ny / mag;

        // 速度依存の加速を避けるため、応答カーブは線形に固定する。
        float m = MathF.Min(mag, 1f);

        if (settings is not null)
        {
            var deadzone = Math.Clamp(settings.Deadzone, 0f, 0.95f);
            if (m <= deadzone)
            {
                m = 0f;
            }
            else
            {
                m = (m - deadzone) / (1f - deadzone);
            }

            var exponent = Math.Clamp(settings.ResponseCurveExponent, 0.1f, 5f);
            m = MathF.Pow(m, exponent);
            m = EvaluateCurve(m, settings.Curve);
        }

        float ad = Math.Clamp(profile.AntiDeadzone, 0f, 0.6f);
        float s = 1f - MathF.Exp(-m / AntiDeadzoneKnee);
        float lift = ad * s;
        m = lift + (1f - lift) * m;

        float outer = Math.Clamp(profile.OuterDeadzone, 0f, 0.5f);
        m = MathF.Min(m / (1f - outer), 1f);

        float outX = dirX * m;
        float outY = dirY * m;

        if (!float.IsFinite(outX)) outX = 0f;
        if (!float.IsFinite(outY)) outY = 0f;
        outX = Math.Clamp(outX, -1f, 1f);
        outY = Math.Clamp(outY, -1f, 1f);

        if (MathF.Abs(outX) < SnapToZero) outX = 0f;
        if (MathF.Abs(outY) < SnapToZero) outY = 0f;
        return (outX, outY);
    }

    public static float GetSensitivityScale(MappingProfile profile, StickSettings? settings = null)
    {
        var sensitivity = Math.Clamp(profile.MouseSensitivity, MinSensitivity, MaxSensitivity);
        if (settings is not null)
        {
            sensitivity = Math.Clamp(
                sensitivity * settings.SensitivityMultiplier,
                MinSensitivity,
                MaxSensitivity);
        }

        return sensitivity * StickPerPixelAtUnitSensitivity;
    }

    private static float EvaluateCurve(float input, IReadOnlyList<CurvePoint> points)
    {
        if (points.Count == 0)
        {
            return input;
        }

        var ordered = points
            .Where(point => float.IsFinite(point.Input) && float.IsFinite(point.Output))
            .OrderBy(point => point.Input)
            .ToArray();
        if (ordered.Length == 0)
        {
            return input;
        }

        input = Math.Clamp(input, 0f, 1f);
        if (input <= ordered[0].Input) return Math.Clamp(ordered[0].Output, 0f, 1f);
        for (var i = 1; i < ordered.Length; i++)
        {
            if (input > ordered[i].Input) continue;
            var left = ordered[i - 1];
            var right = ordered[i];
            var span = Math.Max(0.0001f, right.Input - left.Input);
            var t = (input - left.Input) / span;
            return Math.Clamp(left.Output + (right.Output - left.Output) * t, 0f, 1f);
        }

        return Math.Clamp(ordered[^1].Output, 0f, 1f);
    }

    public void Reset()
    {
        _filteredX = 0f;
        _filteredY = 0f;
    }
}
