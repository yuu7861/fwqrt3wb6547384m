using System.IO.MemoryMappedFiles;

namespace PadBridge.Core.Input;

public readonly record struct AimAssistSample(
    bool Active,
    float YawErrorDegrees,
    float PitchErrorDegrees,
    float Weight,
    float OutputGain,
    float MaxIncrement);

public sealed class AimBridge : IDisposable
{
    private const uint ExpectedMagic = 0x314D4941;
    private const string MappingName = @"Local\vnesp_aim";
    private const long MappingSize = sizeof(uint) * 8 + sizeof(float) * 5;
    private const long SequenceOffset = sizeof(uint);
    private const long EnabledOffset = sizeof(uint) * 2;
    private const long ActiveOffset = sizeof(uint) * 3;
    private const long AgeMsOffset = sizeof(uint) * 7;
    private const long YawErrorOffset = sizeof(uint) * 8;
    private const long PitchErrorOffset = YawErrorOffset + sizeof(float);
    private const long WeightOffset = PitchErrorOffset + sizeof(float);
    private const long OutputGainOffset = WeightOffset + sizeof(float);
    private const long MaxIncrementOffset = OutputGainOffset + sizeof(float);
    private const long RetryIntervalMs = 2_000;
    private const long WriterFrameIntervalMs = 8;
    private const long StaleFrameCount = 3;
    private const long StaleIntervalMs = WriterFrameIntervalMs * StaleFrameCount;
    private const uint MaxSampleAgeMs = 200;

    private readonly object _sync = new();
    private MemoryMappedFile? _mapping;
    private MemoryMappedViewAccessor? _view;
    private uint _lastSequence;
    private long _lastSequenceAt;
    private long _nextOpenAttemptAt;
    private bool _hasSequenceSample;
    private bool _disposed;

    public AimAssistSample Read()
    {
        lock (_sync)
        {
            if (_disposed)
            {
                return default;
            }

            var now = Environment.TickCount64;
            if (_view is null)
            {
                if (now < _nextOpenAttemptAt)
                {
                    return default;
                }

                if (!TryOpen())
                {
                    _nextOpenAttemptAt = now + RetryIntervalMs;
                    return default;
                }
            }

            try
            {
                Thread.MemoryBarrier();
                if (_view!.ReadUInt32(0) != ExpectedMagic)
                {
                    return default;
                }

                var sequenceBefore = _view.ReadUInt32(SequenceOffset);
                if ((sequenceBefore & 1) != 0)
                {
                    return default;
                }

                var enabled = _view.ReadUInt32(EnabledOffset);
                var active = _view.ReadUInt32(ActiveOffset);
                var ageMs = _view.ReadUInt32(AgeMsOffset);
                var yawError = _view.ReadSingle(YawErrorOffset);
                var pitchError = _view.ReadSingle(PitchErrorOffset);
                var weight = _view.ReadSingle(WeightOffset);
                var outputGain = _view.ReadSingle(OutputGainOffset);
                var maxIncrement = _view.ReadSingle(MaxIncrementOffset);
                Thread.MemoryBarrier();
                var sequenceAfter = _view.ReadUInt32(SequenceOffset);
                if (sequenceBefore != sequenceAfter || (sequenceAfter & 1) != 0)
                {
                    return default;
                }

                if (!_hasSequenceSample)
                {
                    _lastSequence = sequenceAfter;
                    _lastSequenceAt = now;
                    _hasSequenceSample = true;
                    return default;
                }

                if (sequenceAfter != _lastSequence)
                {
                    _lastSequence = sequenceAfter;
                    _lastSequenceAt = now;
                }
                else if (now - _lastSequenceAt >= StaleIntervalMs)
                {
                    return default;
                }

                if (enabled != 1 || active != 1 || ageMs > MaxSampleAgeMs ||
                    !float.IsFinite(weight) || weight <= 0f ||
                    !float.IsFinite(outputGain) || outputGain < 0f ||
                    !float.IsFinite(maxIncrement) || maxIncrement < 0f)
                {
                    return default;
                }

                return new AimAssistSample(
                    true,
                    float.IsFinite(yawError) ? yawError : 0f,
                    float.IsFinite(pitchError) ? pitchError : 0f,
                    Math.Clamp(weight, 0f, 1f),
                    Math.Clamp(outputGain, 0f, 0.5f),
                    Math.Clamp(maxIncrement, 0f, 0.5f));
            }
            catch
            {
                CloseMapping();
                _nextOpenAttemptAt = now + RetryIntervalMs;
                return default;
            }
        }
    }

    private bool TryOpen()
    {
        try
        {
            _mapping = MemoryMappedFile.CreateOrOpen(
                MappingName,
                MappingSize,
                MemoryMappedFileAccess.ReadWrite);
            _view = _mapping.CreateViewAccessor(0, MappingSize, MemoryMappedFileAccess.ReadWrite);
            _hasSequenceSample = false;
            return true;
        }
        catch
        {
            CloseMapping();
            return false;
        }
    }

    private void CloseMapping()
    {
        var view = _view;
        var mapping = _mapping;
        _view = null;
        _mapping = null;
        _hasSequenceSample = false;

        try
        {
            view?.Dispose();
        }
        catch
        {
        }

        try
        {
            mapping?.Dispose();
        }
        catch
        {
        }
    }

    public void Dispose()
    {
        lock (_sync)
        {
            if (_disposed)
            {
                return;
            }

            CloseMapping();
            _disposed = true;
        }
    }
}
