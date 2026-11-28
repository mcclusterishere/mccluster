using System;
using System.IO;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Linq;
using System.Net;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
namespace McClusterDesktop {
    // The test owns the input stream. Capture never opens a Windows recording device.
    internal sealed class FixtureAudio : ICallAudio
    {
        private readonly Stopwatch clock = Stopwatch.StartNew();
        private readonly string[] inputs;
        private readonly object sync = new object();
        private Action<short[]> deliver;
        private readonly WinMmCallAudio output;
        private readonly bool speaker;
        internal int Opens, Closes, Plays;
        internal long BargeOnset, Canceled, PlaybackDone;
        internal readonly long[] DeviceCursorAt = new long[2], DeviceCursorSamples = new long[2];
        internal readonly long[] SpeechEnd = new long[2], Pcm = new long[2], Duration = new long[2], NonSilent = new long[2];
        internal string Error, DeviceError;

        internal FixtureAudio(string fixtures, bool useSpeaker)
        {
            inputs = new[] { Path.Combine(fixtures, "first.wav"), Path.Combine(fixtures, "second.wav") };
            speaker = useSpeaker;
            output = new WinMmCallAudio(delegate(uint samples)
            {
                int turn = Volatile.Read(ref Plays) - 1;
                if (turn < 0 || turn > 1) return;
                DeviceCursorSamples[turn] = samples;
                DeviceCursorAt[turn] = clock.ElapsedMilliseconds;
            });
        }

        private sealed class Lease : IDisposable
        {
            private Action close;
            internal Lease(Action callback) { close = callback; }
            public void Dispose() { var action = Interlocked.Exchange(ref close, null); if (action != null) action(); }
        }

        public IDisposable Capture(Action<short[]> frame, Action<Exception> fault)
        {
            lock (sync)
            {
                if (deliver != null) throw new InvalidOperationException("Capture was opened twice.");
                deliver = frame;
                Opens++;
            }
            return new Lease(delegate { lock (sync) { deliver = null; Closes++; } });
        }

        // Uncompressed PCM16, mono, 16 kHz. Scan chunks to accept optional WAV metadata.
        private static short[] ReadWave(string path)
        {
            using (var reader = new BinaryReader(File.OpenRead(path)))
            {
                if (new string(reader.ReadChars(4)) != "RIFF") throw new InvalidDataException("Expected RIFF.");
                reader.ReadUInt32();
                if (new string(reader.ReadChars(4)) != "WAVE") throw new InvalidDataException("Expected WAVE.");
                bool valid = false;
                while (reader.BaseStream.Position + 8 <= reader.BaseStream.Length)
                {
                    var kind = new string(reader.ReadChars(4));
                    int count = reader.ReadInt32();
                    long next = reader.BaseStream.Position + count + (count & 1);
                    if (count < 0 || next > reader.BaseStream.Length + 1) throw new InvalidDataException("Invalid WAV chunk.");
                    if (kind == "fmt ")
                    {
                        int format = reader.ReadUInt16(), channels = reader.ReadUInt16(), rate = reader.ReadInt32();
                        reader.ReadInt32(); reader.ReadUInt16();
                        valid = format == 1 && channels == 1 && rate == 16000 && reader.ReadUInt16() == 16;
                    }
                    if (kind == "data")
                    {
                        if (!valid || count <= 0 || count > 640000 || count % 2 != 0)
                            throw new InvalidDataException("Expected at most 20 seconds of PCM16 mono 16 kHz.");
                        var samples = new short[count / 2];
                        for (int i = 0; i < samples.Length; i++) samples[i] = reader.ReadInt16();
                        return samples;
                    }
                    reader.BaseStream.Position = next;
                }
                throw new InvalidDataException("Missing WAV payload.");
            }
        }

        internal async Task Feed(int turn)
        {
            try
            {
                var samples = ReadWave(inputs[turn]);
                int first = Array.FindIndex(samples, s => Math.Abs((int)s) > 260);
                int last = Array.FindLastIndex(samples, s => Math.Abs((int)s) > 260);
                if (first < 0) throw new InvalidDataException("Silent input fixture.");
                for (int n = Math.Max(0, first / 320 - 3); n <= last / 320 + 36; n++)
                {
                    var frame = new short[320];
                    if (n * 320 < samples.Length)
                        Array.Copy(samples, n * 320, frame, 0, Math.Min(320, samples.Length - n * 320));
                    if (turn == 1 && n == first / 320) BargeOnset = clock.ElapsedMilliseconds;
                    Action<short[]> handler;
                    lock (sync) handler = deliver;
                    if (handler == null) throw new InvalidOperationException("Capture closed during input.");
                    handler(frame);
                    await Task.Delay(20).ConfigureAwait(false);
                    if (n == last / 320) SpeechEnd[turn] = clock.ElapsedMilliseconds;
                }
            }
            catch (Exception ex) { Error = ex.Message; }
        }

        private async Task Barge()
        {
            await Task.Delay(100).ConfigureAwait(false);
            await Feed(1).ConfigureAwait(false);
        }

        public async Task PlayAsync(CallPcm pcm, CancellationToken cancel)
        {
            int turn = Interlocked.Increment(ref Plays) - 1;
            if (turn > 1) throw new InvalidOperationException("Unexpected third playback.");
            int audible = Array.FindIndex(pcm.Samples, s => Math.Abs((int)s) >= 64);
            if (audible < 0) throw new InvalidDataException("Silent synthesized answer.");
            Pcm[turn] = clock.ElapsedMilliseconds;
            NonSilent[turn] = Pcm[turn] + (long)Math.Round(audible * 1000d / pcm.SampleRate);
            Duration[turn] = (long)Math.Ceiling(pcm.Samples.Length * 1000d / pcm.SampleRate);
            Task next = turn == 0 ? Barge() : null;
            try
            {
                if (speaker && DeviceError == null)
                {
                    try { await output.PlayAsync(pcm, cancel).ConfigureAwait(false); }
                    catch (InvalidOperationException ex)
                    {
                        if (!ex.Message.StartsWith("Cannot open the default speaker", StringComparison.Ordinal)) throw;
                        DeviceError = ex.Message;
                    }
                }
                if (!speaker || DeviceError != null) await Task.Delay((int)Duration[turn], cancel).ConfigureAwait(false);
                if (turn == 1) PlaybackDone = clock.ElapsedMilliseconds;
            }
            catch (OperationCanceledException) { if (turn == 0) Canceled = clock.ElapsedMilliseconds; throw; }
            finally { GC.KeepAlive(next); }
        }
    }

    // Compile this file alongside the normal app sources with /main:McClusterDesktop.NativeVoiceSmoke.
    // Supply a WAV-fixture directory, evidence directory and fresh temporary job store.
    // A fourth argument of "speaker" selects the product's WinMM output device.
    internal static class NativeVoiceSmoke
    {
        private const string ModelName = "qwen2.5:0.5b";
        private const string FixtureOwner = "10000000-0000-4000-8000-000000000011";
        private const string FixtureOrg = "20000000-0000-4000-8000-000000000011";

        // This isolated voice test supplies a synthetic first-party account response.
        // No account, credentials, remote dispatcher, microphone or speaker are needed.
        private sealed class FixtureOwnerPage : IOwnerChatPage
        {
            private readonly string session = Guid.NewGuid().ToString("D");
            public Task<Dictionary<string, object>> RequestAsync(OwnerChatOperation operation, Dictionary<string, object> arguments)
            {
                if (operation != OwnerChatOperation.VerifyOwnerLocal || arguments.Count != 0)
                    throw new InvalidOperationException("The local voice fixture supports only the owner check.");
                return Task.FromResult(new Dictionary<string, object> {
                    { "owner_id", FixtureOwner }, { "org_id", FixtureOrg }, { "session_id", session }
                });
            }
        }
        private static Form form;
        private static FixtureAudio audio;
        private static JobStore store;
        private static Label callStatus;
        private static string evidence;
        private static bool useSpeaker;
        private static int exitCode = 1;

        private static void Log(string message)
        {
            string line = DateTime.UtcNow.ToString("o") + " " + message;
            Console.WriteLine(line);
            File.AppendAllText(Path.Combine(evidence, "native-voice-stages.txt"), line + Environment.NewLine);
        }

        private static Control ControlNamed(string name) { return form.Controls.Find(name, true).Single(); }
        private static void Click(string name) { ((Button)ControlNamed(name)).PerformClick(); }

        private static async Task WaitFor(Func<bool> predicate, int seconds, string description)
        {
            var elapsed = Stopwatch.StartNew();
            while (!predicate())
            {
                if (audio.Error != null) throw new InvalidOperationException(audio.Error);
                if (callStatus.Text.StartsWith("No spoken reply.", StringComparison.Ordinal))
                    throw new InvalidOperationException(callStatus.Text + " " + ControlNamed("chatStatus").Text);
                if (elapsed.Elapsed.TotalSeconds > seconds)
                    throw new TimeoutException(description + ". " + callStatus.Text + " " + ControlNamed("chatStatus").Text);
                await Task.Delay(25);
            }
            Log(description);
        }

        [STAThread]
        internal static int Main(string[] args)
        {
            if (args.Length < 3 || args.Length > 4 || (args.Length == 4 && args[3] != "speaker"))
            {
                Console.Error.WriteLine("Usage: NativeVoiceSmoke fixture-directory evidence-directory fresh-job-directory [speaker]");
                return 2;
            }
            evidence = args[1];
            Directory.CreateDirectory(evidence);
            try
            {
                if (Directory.Exists(args[2])) throw new IOException("A fresh test store is required.");
                useSpeaker = args.Length == 4;
                // The fixture exposes only the owner check. The HTTP proxy allows only local Ollama.
                WebRequest.DefaultWebProxy = new WebProxy("http://127.0.0.1:1", false,
                    new[] { "^http://127\\.0\\.0\\.1:11434/" });
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                store = new JobStore(args[2]);
                audio = new FixtureAudio(args[0], useSpeaker);
                form = new PrimeChatForm(store, delegate { }, null, new OwnerChatTransport(new FixtureOwnerPage()),
                    new OfflineCallSpeech(), audio);
                form.StartPosition = FormStartPosition.Manual;
                form.Location = new Point(-7400, -7400);
                form.ShowInTaskbar = false;
                callStatus = (Label)ControlNamed("callStatus");
                callStatus.TextChanged += delegate { Log(callStatus.Text); };
                ControlNamed("chatStatus").TextChanged += delegate { Log(ControlNamed("chatStatus").Text); };
                form.Shown += OnShown;
                Log("Starting native voice proof.");
                Application.Run(form);
            }
            catch (Exception ex) { Log(ex.ToString()); }
            return exitCode;
        }

        private static async void OnShown(object sender, EventArgs args)
        {
            try { await Run(); exitCode = 0; Log("PASS"); }
            catch (Exception ex) { Log(ex.ToString()); }
            finally { form.Close(); }
        }

        private static bool IsResident()
        {
            using (var web = new WebClient())
            {
                var response = Json.Parse(web.DownloadString("http://127.0.0.1:11434/api/ps"));
                return Json.List(response, "models").Cast<object>().Any(model =>
                    Json.Str(model, "name") == ModelName && Json.Num(model, "size_vram") > 0);
            }
        }

        private static async Task Run()
        {
            var models = (ComboBox)ControlNamed("modelPicker");
            var start = ControlNamed("startCall");
            var mute = ControlNamed("muteCall");
            var end = ControlNamed("endCall");
            await WaitFor(() => models.Enabled && models.Items.Contains(ModelName), 45, "Selected model discovered");
            if (audio.Opens != 0) throw new InvalidOperationException("Microphone opened before Start.");
            models.SelectedItem = ModelName;
            await WaitFor(() => start.Enabled, 45, "Offline voice pack ready");

            Click("startCall");
            await WaitFor(() => audio.Opens == 1 && mute.Enabled && end.Enabled, 10, "Start opened fixture capture");
            if (models.Enabled || ControlNamed("targetPicker").Enabled)
                throw new InvalidOperationException("Active call allowed a model or route change.");
            Click("muteCall");
            await WaitFor(() => audio.Closes == 1, 5, "Mute closed capture");
            Click("muteCall");
            await WaitFor(() => audio.Opens == 2, 5, "Unmute reopened capture");

            bool warm = IsResident();
            Log("GPU resident before first input: " + warm);
            var firstInput = audio.Feed(0);
            await WaitFor(() => audio.Plays > 0, 150, "First reply PCM available");
            await WaitFor(() => audio.Canceled > 0, 15, "Speech interrupted the prior reply");
            await firstInput;
            await WaitFor(() => audio.PlaybackDone > 0 && callStatus.Text.StartsWith("Listening", StringComparison.Ordinal),
                150, "Second reply finished playing");
            WriteTiming(warm);
            form.ClientSize = new Size(880, 800);
            await Task.Delay(150);
            SaveWindow("native-call-two-turns.png");
            form.ClientSize = new Size(390, 960);
            await Task.Delay(150);
            var clipped = ClippedControls();
            SaveWindow("native-call-two-turns-390.png");
            Click("endCall");
            await WaitFor(() => audio.Closes == 2 && !end.Enabled, 10, "End released capture");

            var verified = VerifyJobs();
            var proof = new Dictionary<string, object>
            {
                { "account_authority", "synthetic owner fixture" }, { "capture", "recorded WAV fixtures" },
                { "timing", Timing(warm) }, { "verified_jobs", verified },
                { "capture_opens", audio.Opens }, { "capture_closes", audio.Closes },
                { "clipped_at_390", clipped }
            };
            File.WriteAllText(Path.Combine(evidence, "native-voice-proof.json"), Json.Pretty(proof));
            if (clipped.Count > 0) throw new InvalidOperationException("390px clipping: " + string.Join(", ", clipped));
        }

        // Ask Windows to render just this test form. WinForms DrawToBitmap omits RichEdit text.
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool PrintWindow(IntPtr window, IntPtr surface, uint flags);

        private static void SaveWindow(string name)
        {
            form.Refresh();
            using (var bitmap = new Bitmap(form.Width, form.Height))
            using (var graphics = Graphics.FromImage(bitmap))
            {
                var surface = graphics.GetHdc();
                bool ok;
                try { ok = PrintWindow(form.Handle, surface, 2); }
                finally { graphics.ReleaseHdc(surface); }
                if (!ok) throw new IOException("Windows could not capture the test form.");
                bitmap.Save(Path.Combine(evidence, name), System.Drawing.Imaging.ImageFormat.Png);
            }
        }

        private static List<string> ClippedControls()
        {
            var clipped = new List<string>();
            foreach (string name in new[] { "startCall", "muteCall", "endCall", "callStatus",
                "send", "prompt", "conversation", "targetPicker", "modelPicker", "projects", "ownerWorkspace" })
            {
                var control = ControlNamed(name);
                var position = form.PointToClient(control.PointToScreen(Point.Empty));
                if (!control.Visible || !form.ClientRectangle.Contains(new Rectangle(position, control.Size)))
                    clipped.Add(name);
            }
            return clipped;
        }

        private static Dictionary<string, object> Timing(bool warm)
        {
            var turns = new List<Dictionary<string, object>>();
            for (int i = 0; i < 2; i++)
            {
                long end = audio.SpeechEnd[i];
                turns.Add(new Dictionary<string, object>
                {
                    { "turn", i + 1 }, { "input_end_to_pcm_ms", audio.Pcm[i] - end },
                    { "input_end_to_first_positive_cursor_ms", audio.DeviceCursorAt[i] > 0 ?
                        (object)(audio.DeviceCursorAt[i] - end) : null },
                    { "first_device_sample_position", audio.DeviceCursorSamples[i] },
                    { "generated_ms", audio.Duration[i] }
                });
            }
            return new Dictionary<string, object>
            {
                { "gpu_resident_before_first_input", warm }, { "model", ModelName },
                { "playback", useSpeaker && audio.DeviceError == null ? "WinMM default output" : "simulated playback clock" },
                { "speaker_error", audio.DeviceError }, { "barge_onset_to_return_after_cancel_ms", audio.Canceled - audio.BargeOnset },
                { "first_pcm_to_canceled_return_ms", audio.Canceled - audio.Pcm[0] }, { "turns", turns }
            };
        }

        private static void WriteTiming(bool warm)
        {
            File.WriteAllText(Path.Combine(evidence, "native-voice-timing.json"), Json.Pretty(Timing(warm)));
        }

        private static List<Dictionary<string, object>> VerifyJobs()
        {
            var jobs = store.OpenOwnerChat(FixtureOwner, FixtureOrg).List().OrderBy(job => job.CreatedAt).ToArray();
            if (jobs.Length != 2) throw new InvalidOperationException("Expected exactly two signed chat turns.");
            var rows = new List<Dictionary<string, object>>();
            using (var key = DeviceKey.Load(store.Root))
            {
                foreach (var job in jobs)
                {
                    var verification = ReceiptVerifier.Verify(job.ToDictionary(), key.KeyId, false);
                    if (!Convert.ToBoolean(verification["verified"]) || job.State != "done" ||
                        job.Target != "local-device" || Json.Str(job.Input, "model") != ModelName ||
                        Json.Str(job.Result, "model") != ModelName || !ControlNamed("conversation").Text.Contains(job.Id))
                        throw new InvalidOperationException("Verification failed for " + job.Id);
                    rows.Add(new Dictionary<string, object>
                    {
                        { "id", job.Id }, { "recognized", Json.Str(job.Input, "prompt") },
                        { "reply", Json.Str(job.Result, "content") }, { "requested_model", Json.Str(job.Input, "model") },
                        { "served_model", Json.Str(job.Result, "model") }, { "hardware", Json.Str(job.Receipt, "hardware_mode") },
                        { "after_run", Json.Str(job.Receipt, "loaded_after_run") }, { "job_ms", Json.Get(job.Receipt, "duration_ms") },
                        { "verified", verification["verified"] }, { "input_matches", verification["input_matches"] },
                        { "output_matches", verification["output_matches"] }, { "history_jobs", Json.List(job.Input, "history_jobs") }
                    });
                }
            }
            if (!Json.List(jobs[1].Input, "history_jobs").Contains(jobs[0].Id))
                throw new InvalidOperationException("Second turn lacks signed history from the first.");
            return rows;
        }
    }
}
