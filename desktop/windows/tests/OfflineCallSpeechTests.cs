using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using McClusterDesktop;

internal static class OfflineCallSpeechTests
{
    private sealed class SplitStream : MemoryStream
    {
        private readonly int width;
        internal SplitStream(byte[] data, int width) : base(data, false) { this.width = width; }
        public override int Read(byte[] bytes, int offset, int count) { return base.Read(bytes, offset, Math.Min(count, width)); }
    }

    private static byte[] Frame(byte[] pcm)
    {
        using (var result = new MemoryStream())
        using (var writer = new BinaryWriter(result))
        {
            writer.Write(Encoding.ASCII.GetBytes("RIFF")); writer.Write(pcm.Length + 36);
            writer.Write(Encoding.ASCII.GetBytes("WAVEfmt ")); writer.Write(16);
            writer.Write((short)1); writer.Write((short)1); writer.Write(22050); writer.Write(44100);
            writer.Write((short)2); writer.Write((short)16); writer.Write(Encoding.ASCII.GetBytes("data"));
            writer.Write(pcm.Length); writer.Write(pcm); return result.ToArray();
        }
    }

    private static byte[] Wire(byte[] original)
    {
        using (var bytes = new MemoryStream())
        {
            foreach (byte b in original) { if (b == 10) bytes.WriteByte(13); bytes.WriteByte(b); }
            return bytes.ToArray();
        }
    }

    private static bool Rejected(byte[] bytes)
    {
        try { using (var s = new MemoryStream(bytes)) OfflineCallSpeech.ReadPiperWave(s, CancellationToken.None); }
        catch (InvalidDataException) { return true; }
        return false;
    }

    internal static void Run(Action<bool, string> assert)
    {
        byte[] pcm = Enumerable.Range(0, 256).Select(i => (byte)i).Concat(new byte[] { 13, 10, 13, 13, 10, 13 }).ToArray();
        byte[] frame = Frame(pcm), wire = Wire(frame);
        foreach (int width in new int[] { 1, 2, 7, 44, 16384 })
        {
            using (var stream = new SplitStream(wire, width))
            {
                CallPcm result = OfflineCallSpeech.ReadPiperWave(stream, CancellationToken.None);
                byte[] recovered = new byte[result.Samples.Length * 2];
                Buffer.BlockCopy(result.Samples, 0, recovered, 0, recovered.Length);
                assert(result.SampleRate == 22050 && pcm.SequenceEqual(recovered), "binary Piper WAV round-trips escaped controls and all byte values across " + width + "-byte pipe reads");
            }
        }
        assert(Rejected(wire.Take(wire.Length - 1).ToArray()), "Piper rejects truncated output");
        assert(Rejected(wire.Concat(new byte[] { 22 }).ToArray()), "Piper rejects bytes beyond the declared output");
        assert(Rejected(frame), "Piper rejects a bare newline on its pinned Windows text pipe");
        foreach (int offset in new int[] { 0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40 })
        {
            byte[] bad = (byte[])frame.Clone(); bad[offset] ^= 1;
            assert(Rejected(Wire(bad)), "Piper rejects malformed RIFF/PCM field at byte " + offset);
        }
        byte[] oversized = Frame(new byte[2]);
        Buffer.BlockCopy(BitConverter.GetBytes(22050 * 120 * 2 + 2), 0, oversized, 40, 4);
        Buffer.BlockCopy(BitConverter.GetBytes(22050 * 120 * 2 + 38), 0, oversized, 4, 4);
        assert(Rejected(Wire(oversized)), "Piper rejects excessive PCM before allocating");
        using (var cancel = new CancellationTokenSource())
        using (var input = new SplitStream(wire, 1))
        {
            cancel.Cancel();
            bool cancelled = false;
            try { OfflineCallSpeech.ReadPiperWave(input, cancel.Token); }
            catch (OperationCanceledException) { cancelled = true; }
            assert(cancelled, "Piper cancels a pending frame before returning samples");
        }
    }
}
