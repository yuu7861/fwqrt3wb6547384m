using System.IO.MemoryMappedFiles;

namespace PadBridge.Core.Input;

public readonly record struct TrigBridgeStatus(
    bool MappingOpen,
    bool Alive,
    bool MagicValid,
    bool Enabled,
    uint Want,
    byte InputRt,
    byte OutputRt,
    bool Overridden);

public sealed class TrigBridge : IDisposable
{
    private const uint ExpectedMagic = 0x31475254;
    private const string MappingName = @"Local\vnesp_trig";
    private const long MappingSize = sizeof(uint) * 8;
    private const long MagicOffset = 0;
    private const long SequenceOffset = 4;
    private const long EnabledOffset = 8;
    private const long WantOffset = 12;
    private const long HeldOffset = 16;
    private const long HaveOffset = 20;
    private const long DistanceOffset = 24;
    private const long AgeOffset = 28;

    public static TrigBridge Shared { get; } = new();

    private readonly object _sync = new();
    private MemoryMappedFile? _mapping;
    private MemoryMappedViewAccessor? _view;
    private uint _lastSequence;
    private ulong _lastSequenceAt;
    private bool _hasSequenceSample;
    private bool _alive;

    public bool Open()
    {
        lock (_sync)
        {
            if (_view is not null)
            {
                return true;
            }

            try
            {
                _mapping = MemoryMappedFile.CreateOrOpen(
                    MappingName,
                    MappingSize,
                    MemoryMappedFileAccess.ReadWrite);
                _view = _mapping.CreateViewAccessor(0, MappingSize, MemoryMappedFileAccess.ReadWrite);
                _lastSequence = 0;
                _lastSequenceAt = 0;
                _hasSequenceSample = false;
                _alive = false;
                return true;
            }
            catch
            {
                TryDispose(_view);
                TryDispose(_mapping);
                _view = null;
                _mapping = null;
                return false;
            }
        }
    }

    public void SetHeld(bool held)
    {
        lock (_sync)
        {
            if (_view is null)
            {
                return;
            }

            try
            {
                Thread.MemoryBarrier();
                _view.Write(HeldOffset, held ? 1u : 0u);
                Thread.MemoryBarrier();
            }
            catch
            {
                _alive = false;
            }
        }
    }

    public bool Poll(byte physicalRt, out byte outputRt) =>
        Poll(physicalRt, allowOverride: true, out outputRt, out _);

    public bool Poll(byte physicalRt, out byte outputRt, out TrigBridgeStatus status)
        => Poll(physicalRt, allowOverride: true, out outputRt, out status);

    public bool Poll(byte physicalRt, bool allowOverride, out byte outputRt, out TrigBridgeStatus status)
    {
        lock (_sync)
        {
            outputRt = physicalRt;
            if (_view is null)
            {
                status = new TrigBridgeStatus(false, false, false, false, 0, physicalRt, physicalRt, false);
                return false;
            }

            try
            {
                uint sequence = 0;
                uint magic = 0;
                uint enabled = 0;
                uint want = 0;
                uint held = 0;
                uint have = 0;
                uint distance = 0;
                uint age = 0;
                for (var attempt = 0; attempt < 8; attempt++)
                {
                    Thread.MemoryBarrier();
                    var sequenceBefore = _view.ReadUInt32(SequenceOffset);
                    magic = _view.ReadUInt32(MagicOffset);
                    enabled = _view.ReadUInt32(EnabledOffset);
                    want = _view.ReadUInt32(WantOffset);
                    held = _view.ReadUInt32(HeldOffset);
                    have = _view.ReadUInt32(HaveOffset);
                    distance = _view.ReadUInt32(DistanceOffset);
                    age = _view.ReadUInt32(AgeOffset);
                    Thread.MemoryBarrier();
                    sequence = _view.ReadUInt32(SequenceOffset);
                    if (sequenceBefore == sequence && (sequence & 1) == 0)
                    {
                        break;
                    }
                }

                // Held, Have, DistM, and AgeMs are informational and do not gate overrides.
                _ = held;
                _ = have;
                _ = distance;
                _ = age;

                var now = (ulong)Environment.TickCount64;
                if (!_hasSequenceSample)
                {
                    _lastSequence = sequence;
                    _lastSequenceAt = now;
                    _hasSequenceSample = true;
                }
                else if (sequence != _lastSequence)
                {
                    _lastSequence = sequence;
                    _lastSequenceAt = now;
                    _alive = true;
                }

                if (now - _lastSequenceAt > 300)
                {
                    _alive = false;
                }

                if (!_alive || magic != ExpectedMagic || enabled != 1)
                {
                    status = new TrigBridgeStatus(
                        true, _alive, magic == ExpectedMagic, enabled == 1, want, physicalRt, physicalRt, false);
                    return false;
                }

                if (!allowOverride)
                {
                    status = new TrigBridgeStatus(
                        true, true, true, true, want, physicalRt, physicalRt, false);
                    return false;
                }

                if (want == 0)
                {
                    status = new TrigBridgeStatus(true, true, true, true, want, physicalRt, physicalRt, false);
                    return false;
                }

                outputRt = want == 1 && physicalRt > 30 ? byte.MaxValue : (byte)0;
                status = new TrigBridgeStatus(
                    true, true, true, true, want, physicalRt, outputRt, true);
                return true;
            }
            catch
            {
                _alive = false;
                outputRt = physicalRt;
                status = new TrigBridgeStatus(false, false, false, false, 0, physicalRt, physicalRt, false);
                return false;
            }
        }
    }

    public void Close()
    {
        lock (_sync)
        {
            if (_view is not null)
            {
                try
                {
                    _view.Write(HeldOffset, 0u);
                    Thread.MemoryBarrier();
                    _view.Flush();
                }
                catch
                {
                    _alive = false;
                }

                TryDispose(_view);
                _view = null;
            }

            TryDispose(_mapping);
            _mapping = null;
            _alive = false;
            _lastSequence = 0;
            _lastSequenceAt = 0;
            _hasSequenceSample = false;
        }
    }

    public void Dispose() => Close();

    private static void TryDispose(IDisposable? disposable)
    {
        try
        {
            disposable?.Dispose();
        }
        catch
        {
        }
    }
}
