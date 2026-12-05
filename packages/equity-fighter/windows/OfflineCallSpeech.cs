using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace McClusterDesktop
{
    // Both engines consume local data. The authenticated pack is an optional, per-user install.
    internal sealed class OfflineCallSpeech : ICallSpeech, IDisposable
    {
        private const string PackDigest = "6980b9e730cb99f80a68eadbc60df3f9ad73993811abb84fa1a437f44c45c09e";
        private const string Voice = "en_US-ljspeech-medium.onnx";
        private const string Recognition = "vosk-model-small-en-us-0.15";
        private const int MaxFiles = 383;
        private const int VoiceRate = 22050;
        private readonly object sync = new object();
        private readonly List<FileStream> pinned = new List<FileStream>();
        private readonly string root;
        private List<string> verifiedNames;
        private bool disposed;
        private Vosk recognizer;
        private string validationError;

        internal OfflineCallSpeech()
        {
            string configured = Environment.GetEnvironmentVariable("MCCLUSTER_VOICE_PACK");
            if (String.IsNullOrWhiteSpace(configured))
                configured = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "McClusterDesktop", "voice");
            try
            {
                // Exclude network/device paths and relative path expansion.
                if (configured.Length >= 3 && Char.IsLetter(configured[0]) && configured[1] == ':' &&
                    (configured[2] == '\\' || configured[2] == '/') &&
                    new DriveInfo(configured.Substring(0, 3)).DriveType == DriveType.Fixed)
                    root = Path.GetFullPath(configured).TrimEnd(Path.DirectorySeparatorChar);
            }
            catch (Exception) { }
        }

        public string UnavailableReason
        {
            get
            {
                lock (sync)
                {
                    if (disposed) return "The local speech engine is closed.";
                    if (IntPtr.Size != 8) return "The offline voice pack requires the x64 EquityNet client.";
                    if (root == null || !File.Exists(Path.Combine(root, Voice)))
                        return "Install the offline English voice pack on this device to start a call.";
                    if (pinned.Count != 0 || validationError != null) return validationError;
                    try { VerifyPack(); }
                    catch (Exception)
                    {
                        Unpin();
                        validationError = "The offline voice pack failed its integrity check. Restore the verified pack and reopen chat.";
                    }
                    return validationError;
                }
            }
        }

        private static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant(); }

        private void Collect(string directory, List<string> names, int depth, ref int directories)
        {
            if (++directories > 47 || depth > 12 || (File.GetAttributes(directory) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException();
            foreach (string path in Directory.EnumerateFileSystemEntries(directory))
            {
                FileAttributes flags = File.GetAttributes(path);
                if ((flags & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException();
                if ((flags & FileAttributes.Directory) != 0) Collect(path, names, depth + 1, ref directories);
                else
                {
                    if (names.Count >= MaxFiles) throw new InvalidDataException();
                    names.Add(path.Substring(root.Length + 1).Replace('\\', '/'));
                }
            }
        }

        private List<string> Inventory()
        {
            for (DirectoryInfo d = new DirectoryInfo(root); d != null; d = d.Parent)
                if ((d.Attributes & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException();
            var names = new List<string>();
            int directories = 0;
            Collect(root, names, 0, ref directories);
            if (names.Count != MaxFiles) throw new InvalidDataException();
            names.Sort(StringComparer.Ordinal);
            return names;
        }

        private void VerifyPack()
        {
            List<string> names = Inventory();
            var manifest = new StringBuilder();
            using (SHA256 sha = SHA256.Create())
            {
                long bytes = 0;
                foreach (string name in names)
                {
                    // Read sharing keeps verified content immutable while a native engine uses it.
                    var file = new FileStream(Path.Combine(root, name), FileMode.Open, FileAccess.Read, FileShare.Read);
                    pinned.Add(file);
                    bytes += file.Length;
                    if (bytes > 320000000) throw new InvalidDataException();
                    manifest.Append(Hex(sha.ComputeHash(file))).Append("  ").Append(name).Append('\n');
                }
                if (Hex(sha.ComputeHash(Encoding.UTF8.GetBytes(manifest.ToString()))) != PackDigest)
                    throw new InvalidDataException();
                verifiedNames = names;
            }
        }

        private void CheckRuntimeFiles()
        {
            // New files may be dropped next to a verified DLL after first use. Existing files
            // are still pinned against writes/deletion. Check the directory shape before loading code.
            List<string> names = Inventory();
            for (int i = 0; i < names.Count; i++)
                if (!String.Equals(names[i], verifiedNames[i], StringComparison.Ordinal)) throw new InvalidDataException();
        }

        private void RequireReady()
        {
            string reason = UnavailableReason;
            if (reason != null) throw new InvalidOperationException(reason);
        }

        public Task<string> TranscribeAsync(short[] pcm16Mono16k, CancellationToken cancellation)
        {
            if (pcm16Mono16k == null || pcm16Mono16k.Length == 0 || pcm16Mono16k.Length > 16000 * 120)
                throw new ArgumentException("Voice recognition accepts up to two minutes of mono PCM.");
            return Task.Run(delegate
            {
                lock (sync)
                {
                    cancellation.ThrowIfCancellationRequested();
                    RequireReady();
                    if (recognizer == null)
                    {
                        CheckRuntimeFiles();
                        recognizer = new Vosk(root, Recognition);
                    }
                    return recognizer.Read(pcm16Mono16k, cancellation);
                }
            }, cancellation);
        }

        public Task<CallPcm> SynthesizeAsync(string reply, CancellationToken cancellation)
        {
            if (String.IsNullOrWhiteSpace(reply) || reply.Length > 3200)
                throw new ArgumentException("The reply exceeds the offline voice limit or is empty.");
            return Task.Run(delegate
            {
                lock (sync)
                {
                    cancellation.ThrowIfCancellationRequested();
                    RequireReady();
                    CheckRuntimeFiles();
                    return Speak(reply, cancellation);
                }
            }, cancellation);
        }

        private Piper piper;

        private CallPcm Speak(string reply, CancellationToken cancellation)
        {
            if (piper != null && !piper.CanContinue()) { piper.Dispose(); piper = null; }
            if (piper == null) piper = new Piper(root);
            try { return piper.Speak(reply, cancellation); }
            catch { piper.Dispose(); piper = null; throw; }
        }

        // One process per adapter, one outstanding request under sync. A cancelled child is never reused.
        private sealed class Piper : IDisposable
        {
            private readonly Process child;
            private readonly Task errors;
            private CancellationTokenRegistration previous;
            private int stopped;

            internal Piper(string root)
            {
                string dir = Path.Combine(root, "piper");
                var start = new ProcessStartInfo(Path.Combine(dir, "piper.exe"),
                    "--quiet --output_file - --model \"" + Path.Combine(root, Voice) + "\" --espeak_data \"" + Path.Combine(dir, "espeak-ng-data") + "\"");
                start.WorkingDirectory = dir;
                start.CreateNoWindow = true;
                start.UseShellExecute = false;
                start.RedirectStandardInput = start.RedirectStandardOutput = start.RedirectStandardError = true;
                start.EnvironmentVariables.Clear();
                start.EnvironmentVariables["SystemRoot"] = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
                start.EnvironmentVariables["PATH"] = Environment.SystemDirectory;
                child = new Process { StartInfo = start };
                try
                {
                    if (!child.Start()) throw new InvalidOperationException("Local speech synthesis could not start.");
                    errors = child.StandardError.BaseStream.CopyToAsync(Stream.Null);
                }
                catch { Dispose(); throw; }
            }

            internal bool CanContinue()
            {
                // Dispose waits out a callback already killing the previous turn's process.
                previous.Dispose();
                return Volatile.Read(ref stopped) == 0 && !child.HasExited;
            }

            [DllImport("kernel32.dll", SetLastError = true)]
            private static extern bool PeekNamedPipe(Microsoft.Win32.SafeHandles.SafeFileHandle pipe, IntPtr data, uint size, IntPtr read, out uint available, IntPtr left);

            private void CheckOutputBoundary()
            {
                var output = child.StandardOutput.BaseStream as FileStream;
                uint available;
                if (output == null || !PeekNamedPipe(output.SafeFileHandle, IntPtr.Zero, 0, IntPtr.Zero, out available, IntPtr.Zero) || available != 0)
                    throw new InvalidDataException("The local voice pipe has no verified frame boundary.");
            }

            private void Stop()
            {
                Interlocked.Exchange(ref stopped, 1);
                try { if (!child.HasExited) child.Kill(); }
                catch (InvalidOperationException) { }
                catch (System.ComponentModel.Win32Exception) { }
            }

            internal CallPcm Speak(string reply, CancellationToken cancellation)
            {
                // Keep this registration through playback: an interruption also retires the idle child.
                previous = cancellation.Register(Stop);
                using (var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(45)))
                using (deadline.Token.Register(Stop))
                {
                    CallPcm audio = null;
                    try
                    {
                        cancellation.ThrowIfCancellationRequested();
                        CheckOutputBoundary();
                        var line = new StringBuilder(reply.Length + 1);
                        foreach (char c in reply) line.Append(Char.IsControl(c) ? ' ' : c);
                        byte[] message = Encoding.UTF8.GetBytes(line.Append('\n').ToString());
                        try
                        {
                            Stream input = child.StandardInput.BaseStream;
                            input.Write(message, 0, message.Length);
                            input.Flush();
                        }
                        finally { Array.Clear(message, 0, message.Length); }
                        audio = ReadPiperWave(child.StandardOutput.BaseStream, cancellation);
                        CheckOutputBoundary();
                        cancellation.ThrowIfCancellationRequested();
                        deadline.Token.ThrowIfCancellationRequested();
                        return audio;
                    }
                    catch
                    {
                        if (audio != null) Array.Clear(audio.Samples, 0, audio.Samples.Length);
                        cancellation.ThrowIfCancellationRequested();
                        if (deadline.IsCancellationRequested) throw new TimeoutException("Local speech synthesis timed out.");
                        throw;
                    }
                }
            }

            public void Dispose()
            {
                previous.Dispose();
                Stop();
                try
                {
                    if (child.WaitForExit(3000) && errors != null) errors.Wait(1000);
                }
                catch (InvalidOperationException) { }
                catch (AggregateException) { }
                finally { child.Dispose(); }
            }
        }

        // The pinned Windows Piper uses CRT text-mode stdout in WAV mode. The CRT expands
        // every LF to CR LF, even inside PCM. Raw mode has no per-turn length. Decode exactly
        // one length-prefixed WAV on its private pipe and discard the process on any mismatch.
        private sealed class WindowsPipeReader : IDisposable
        {
            private readonly Stream stream;
            private readonly CancellationToken token;
            private readonly byte[] wire = new byte[16384];
            private int index, count;

            internal WindowsPipeReader(Stream stream, CancellationToken token) { this.stream = stream; this.token = token; }
            internal bool Buffered { get { return index < count; } }
            private int Peek(bool allowEnd)
            {
                if (index == count)
                {
                    token.ThrowIfCancellationRequested();
                    count = stream.Read(wire, 0, wire.Length);
                    index = 0;
                    if (count == 0 && allowEnd) return -1;
                    if (count == 0) throw new InvalidDataException("The local voice returned an incomplete WAV frame.");
                }
                return wire[index];
            }

            internal int Byte()
            {
                int b = Peek(false); index++;
                if (b == 10) throw new InvalidDataException("The local voice returned an invalid pipe escape.");
                if (b == 13 && Peek(true) == 10) { index++; return 10; }
                return b;
            }

            public void Dispose() { Array.Clear(wire, 0, wire.Length); }
        }

        internal static CallPcm ReadPiperWave(Stream stream, CancellationToken cancellation)
        {
            using (var r = new WindowsPipeReader(stream, cancellation))
            {
                var header = new byte[44];
                for (int i = 0; i < header.Length; i++) header[i] = (byte)r.Byte();
                uint size = BitConverter.ToUInt32(header, 40);
                if (Encoding.ASCII.GetString(header, 0, 4) != "RIFF" || Encoding.ASCII.GetString(header, 8, 8) != "WAVEfmt " ||
                    Encoding.ASCII.GetString(header, 36, 4) != "data" || BitConverter.ToUInt32(header, 16) != 16 ||
                    BitConverter.ToUInt16(header, 20) != 1 || BitConverter.ToUInt16(header, 22) != 1 ||
                    BitConverter.ToUInt32(header, 24) != VoiceRate || BitConverter.ToUInt32(header, 28) != VoiceRate * 2 ||
                    BitConverter.ToUInt16(header, 32) != 2 || BitConverter.ToUInt16(header, 34) != 16 ||
                    size == 0 || size > VoiceRate * 120 * 2 || size % 2 != 0 || BitConverter.ToUInt32(header, 4) != size + 36)
                    throw new InvalidDataException("The local voice returned an invalid WAV frame.");
                short[] output = new short[size / 2];
                try
                {
                    for (int i = 0; i < output.Length; i++) output[i] = (short)(r.Byte() | (r.Byte() << 8));
                    if (r.Buffered) throw new InvalidDataException("The local voice returned unexpected trailing samples.");
                    cancellation.ThrowIfCancellationRequested();
                    return new CallPcm(output, VoiceRate);
                }
                catch { Array.Clear(output, 0, output.Length); throw; }
            }
        }

        private void Unpin() { foreach (FileStream file in pinned) file.Dispose(); pinned.Clear(); }
        public void Dispose()
        {
            lock (sync)
            {
                disposed = true;
                if (piper != null) { piper.Dispose(); piper = null; }
                if (recognizer != null) { recognizer.Dispose(); recognizer = null; }
                Unpin();
            }
        }

        private sealed class Vosk : IDisposable
        {
            [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr LoadLibraryEx(string file, IntPtr reserved, uint flags);
            [DllImport("kernel32.dll", CharSet = CharSet.Ansi, ExactSpelling = true)] private static extern IntPtr GetProcAddress(IntPtr library, string name);
            [DllImport("kernel32.dll")] private static extern bool FreeLibrary(IntPtr library);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate void LogLevel(int level);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate IntPtr ModelNew(byte[] path);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate IntPtr RecNew(IntPtr model, float rate);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate void Release(IntPtr pointer);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate int Accept(IntPtr rec, IntPtr samples, int count);
            [UnmanagedFunctionPointer(CallingConvention.Cdecl)] private delegate IntPtr Result(IntPtr rec);
            private IntPtr library, model;
            private readonly RecNew create;
            private readonly Release freeModel, freeRec;
            private readonly Result result, final;
            private readonly Accept accept;
            private T Export<T>(string symbol) where T : class
            {
                IntPtr function = GetProcAddress(library, symbol);
                if (function == IntPtr.Zero) throw new EntryPointNotFoundException("The local recognition runtime is incomplete.");
                return (T)(object)Marshal.GetDelegateForFunctionPointer(function, typeof(T));
            }

            internal Vosk(string root, string name)
            {
                // Only dependencies next to this authenticated DLL or in System32 are eligible.
                library = LoadLibraryEx(Path.Combine(root, "vosk-win64-0.3.45", "libvosk.dll"), IntPtr.Zero, 0x100 | 0x800);
                if (library == IntPtr.Zero) throw new InvalidOperationException("The verified local recognition runtime could not load.");
                try
                {
                    Export<LogLevel>("vosk_set_log_level")(-1);
                    freeModel = Export<Release>("vosk_model_free");
                    freeRec = Export<Release>("vosk_recognizer_free");
                    create = Export<RecNew>("vosk_recognizer_new");
                    accept = Export<Accept>("vosk_recognizer_accept_waveform_s");
                    result = Export<Result>("vosk_recognizer_result");
                    final = Export<Result>("vosk_recognizer_final_result");
                    model = Export<ModelNew>("vosk_model_new")(Encoding.UTF8.GetBytes(Path.Combine(root, name) + "\0"));
                    if (model == IntPtr.Zero) throw new InvalidOperationException("The offline recognition model could not load.");
                }
                catch { Dispose(); throw; }
            }

            private static void AppendText(StringBuilder text, IntPtr pointer)
            {
                if (pointer == IntPtr.Zero) throw new InvalidDataException();
                int count = 0;
                while (count < 65536 && Marshal.ReadByte(pointer, count) != 0) count++;
                if (count == 65536) throw new InvalidDataException();
                var utf8 = new byte[count];
                Marshal.Copy(pointer, utf8, 0, count);
                var dict = Json.Parse(Encoding.UTF8.GetString(utf8)) as IDictionary<string, object>;
                object value;
                if (dict != null && dict.TryGetValue("text", out value) && value is string && ((string)value).Length != 0)
                {
                    if (text.Length != 0) text.Append(' ');
                    text.Append((string)value);
                }
            }

            internal string Read(short[] pcm, CancellationToken cancelled)
            {
                cancelled.ThrowIfCancellationRequested();
                IntPtr rec = create(model, 16000);
                if (rec == IntPtr.Zero) throw new InvalidOperationException("Local voice recognition could not start.");
                var handle = GCHandle.Alloc(pcm, GCHandleType.Pinned);
                try
                {
                    var text = new StringBuilder();
                    for (int i = 0; i < pcm.Length; i += 1600)
                    {
                        cancelled.ThrowIfCancellationRequested();
                        int status = accept(rec, IntPtr.Add(handle.AddrOfPinnedObject(), i * 2), Math.Min(1600, pcm.Length - i));
                        if (status < 0) throw new InvalidOperationException("Local voice recognition failed.");
                        if (status == 1) AppendText(text, result(rec));
                    }
                    cancelled.ThrowIfCancellationRequested();
                    AppendText(text, final(rec));
                    return text.ToString().Trim();
                }
                finally { handle.Free(); freeRec(rec); }
            }

            public void Dispose()
            {
                if (model != IntPtr.Zero) { freeModel(model); model = IntPtr.Zero; }
                if (library != IntPtr.Zero) { FreeLibrary(library); library = IntPtr.Zero; }
            }
        }
    }
}
