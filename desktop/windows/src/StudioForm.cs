using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace McClusterDesktop
{
    // The Studio window. Its WebView2 has its own profile and loads only Studio's bundled page from a host that
    // exists nowhere on the network: every request is answered here (page assets from McCluster.exe, project
    // media from the Studio folder) and anything else is refused, so the page cannot reach the internet. Web
    // messages are on in this window only; the site window keeps AreHostObjectsAllowed and IsWebMessageEnabled off.
    internal sealed class StudioForm : Form
    {
        internal const string Host = "studio.equitynet.invalid";
        internal const string Origin = "https://" + Host;
        private const long MaxRangeChunk = 2L * 1024 * 1024;

        private readonly WebView2 view = new WebView2();
        private readonly JobStore jobs;
        private readonly StudioStore store;
        private readonly StudioPipeline pipeline;
        private CoreWebView2Environment environment;
        private CancellationTokenSource running;
        private string runningId, runningStage;
        // Core production jobs (StudioCore): previews already checked against the sha256 the worker reported
        // (job id -> file), the only files /core-preview/ serves.
        private readonly Dictionary<string, string> corePreviews = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        internal StudioForm(JobStore jobs)
        {
            this.jobs = jobs;
            store = StudioStore.Default(jobs);
            pipeline = new StudioPipeline(store,
                delegate(Dictionary<string, object> p) { Post(new Dictionary<string, object> { { "type", "project" }, { "project", p } }); },
                delegate(string stage, string text, double fraction)
                {
                    Post(new Dictionary<string, object> { { "type", "progress" }, { "id", runningId }, { "stage", stage }, { "text", text }, { "fraction", Math.Round(fraction, 3) } });
                });
            Text = "Studio · EquityNet";
            Icon embeddedIcon = DesktopWindow.LoadEmbeddedIcon("McClusterDesktop.equity-uprise.ico");
            if (embeddedIcon != null) Icon = embeddedIcon;
            Name = "studio";
            AutoScaleMode = AutoScaleMode.Dpi;
            Size = new Size(1280, 880);
            MinimumSize = new Size(400, 600);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(10, 13, 13);
            view.Dock = DockStyle.Fill;
            view.DefaultBackgroundColor = Color.FromArgb(10, 13, 13);
            view.AllowExternalDrop = false;
            Controls.Add(view);
            Shown += Initialize;
            FormClosing += delegate(object s, FormClosingEventArgs e)
            {
                if (running == null) return;
                if (MessageBox.Show(this, "Studio is still working on a drama. Stop it and close? Finished steps are kept.", "Studio",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) { e.Cancel = true; return; }
                running.Cancel();
            };
        }

        private async void Initialize(object sender, EventArgs args)
        {
            try
            {
                string profile = Path.Combine(jobs.Root, "StudioProfile");
                Directory.CreateDirectory(profile);
                environment = await CoreWebView2Environment.CreateAsync(null, profile, null);
                if (IsDisposed) return;
                await view.EnsureCoreWebView2Async(environment);
                if (IsDisposed) return;
                CoreWebView2 engine = view.CoreWebView2;
                engine.Settings.AreHostObjectsAllowed = false;
                engine.Settings.IsWebMessageEnabled = true;
                engine.Settings.AreDevToolsEnabled = false;
                engine.Settings.AreDefaultContextMenusEnabled = false;
                engine.Settings.IsStatusBarEnabled = false;
                engine.Settings.IsPasswordAutosaveEnabled = false;
                engine.Settings.IsGeneralAutofillEnabled = false;
                engine.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
                engine.WebResourceRequested += Serve;
                engine.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e)
                {
                    if (!IsStudio(e.Uri)) { e.Cancel = true; jobs.Log("studio_navigation_blocked", null); }
                };
                engine.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
                engine.PermissionRequested += delegate(object s, CoreWebView2PermissionRequestedEventArgs e) { e.State = CoreWebView2PermissionState.Deny; };
                engine.DownloadStarting += delegate(object s, CoreWebView2DownloadStartingEventArgs e) { e.Cancel = true; };
                engine.WebMessageReceived += OnMessage;
                jobs.Log("studio_opened", null);
                engine.Navigate(Origin + "/");
            }
            catch (WebView2RuntimeNotFoundException)
            {
                if (!IsDisposed) MessageBox.Show(this, "Studio needs the Microsoft Edge WebView2 Runtime. Install it from Microsoft, then reopen Studio.", "Studio", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            catch (Exception ex)
            {
                jobs.Log("studio_webview_error", "error", ex.GetType().Name);
                if (!IsDisposed) MessageBox.Show(this, "Studio could not open its window (" + ex.GetType().Name + ").", "Studio", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        internal static bool IsStudio(string uri)
        {
            Uri u;
            return Uri.TryCreate(uri, UriKind.Absolute, out u) && u.Scheme == Uri.UriSchemeHttps && string.Equals(u.Host, Host, StringComparison.OrdinalIgnoreCase) && u.IsDefaultPort;
        }

        private const string Csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

        private void Serve(object sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            try
            {
                if (!IsStudio(e.Request.Uri)) { e.Response = environment.CreateWebResourceResponse(null, 403, "Blocked", "Content-Type: text/plain"); return; }
                var uri = new Uri(e.Request.Uri);
                string path = uri.AbsolutePath;
                if (e.Request.Method != "GET") { e.Response = environment.CreateWebResourceResponse(null, 405, "Method Not Allowed", ""); return; }
                if (path == "/" || path == "/index.html") { Asset(e, "index.html"); return; }
                if (path == "/studio.css" || path == "/studio.js") { Asset(e, path.Substring(1)); return; }
                // /media/<project>/<file>
                string[] parts = path.Split('/');
                if (parts.Length == 4 && parts[1] == "media" && StudioIds.IsProject(parts[2]) && StudioIds.IsMedia(parts[3]))
                {
                    string file = store.Media(parts[2], parts[3]);
                    if (File.Exists(file)) { MediaFile(e, file); return; }
                }
                // /core-preview/<job id>: a Core job's preview, only once it was verified for that job
                if (parts.Length == 3 && parts[1] == "core-preview" && StudioCore.IsJobId(parts[2]))
                {
                    string verified;
                    lock (corePreviews) corePreviews.TryGetValue(parts[2], out verified);
                    if (verified != null && File.Exists(verified)) { MediaFile(e, verified); return; }
                }
                e.Response = environment.CreateWebResourceResponse(null, 404, "Not Found", "Content-Type: text/plain");
            }
            catch (Exception ex)
            {
                jobs.Log("studio_serve_error", "error", ex.GetType().Name);
                e.Response = environment.CreateWebResourceResponse(null, 500, "Error", "Content-Type: text/plain");
            }
        }

        private void Asset(CoreWebView2WebResourceRequestedEventArgs e, string name)
        {
            Stream s = StudioAssets.Open(name);
            if (s == null) { e.Response = environment.CreateWebResourceResponse(null, 404, "Not Found", ""); return; }
            var copy = new MemoryStream();
            using (s) s.CopyTo(copy);
            copy.Position = 0;
            e.Response = environment.CreateWebResourceResponse(copy, 200, "OK",
                "Content-Type: " + StudioMedia.Mime(name) + "\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: " + Csp);
        }

        private void MediaFile(CoreWebView2WebResourceRequestedEventArgs e, string file)
        {
            long length = new FileInfo(file).Length;
            string mime = StudioMedia.Mime(file);
            string range = e.Request.Headers.Contains("Range") ? e.Request.Headers.GetHeader("Range") : null;
            long start, end;
            if (StudioMedia.Range(range, length, MaxRangeChunk, out start, out end))
            {
                var chunk = new byte[end - start + 1];
                using (var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    fs.Position = start;
                    int read = 0;
                    while (read < chunk.Length) { int n = fs.Read(chunk, read, chunk.Length - read); if (n <= 0) break; read += n; }
                }
                e.Response = environment.CreateWebResourceResponse(new MemoryStream(chunk), 206, "Partial Content",
                    "Content-Type: " + mime + "\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nContent-Length: " + chunk.Length.ToString(CultureInfo.InvariantCulture) +
                    "\r\nContent-Range: bytes " + start.ToString(CultureInfo.InvariantCulture) + "-" + end.ToString(CultureInfo.InvariantCulture) + "/" + length.ToString(CultureInfo.InvariantCulture));
                return;
            }
            var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            e.Response = environment.CreateWebResourceResponse(stream, 200, "OK",
                "Content-Type: " + mime + "\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nContent-Length: " + length.ToString(CultureInfo.InvariantCulture));
        }

        private void Post(object message)
        {
            if (IsDisposed) return;
            if (InvokeRequired) { try { BeginInvoke((Action)delegate { Post(message); }); } catch (InvalidOperationException) { } return; }
            if (view.CoreWebView2 == null) return;
            try { view.CoreWebView2.PostWebMessageAsJson(Json.Compact(message)); } catch (Exception) { }
        }

        private async void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!IsStudio(e.Source)) return;
            object msg;
            try { msg = Json.Parse(e.WebMessageAsJson); } catch (Exception) { return; }
            string id = Json.Str(msg, "id");
            string op = Json.Str(msg, "op");
            var args = Json.Obj(StudioProject.Mutable(Json.Get(msg, "args"))) ?? new Dictionary<string, object>();
            var reply = new Dictionary<string, object> { { "type", "reply" }, { "id", id } };
            try
            {
                reply["result"] = await HandleRequest(op, args);
                reply["ok"] = true;
            }
            catch (Exception ex)
            {
                reply["ok"] = false;
                reply["error"] = ex is AggregateException && ex.InnerException != null ? ex.InnerException.Message : ex.Message;
            }
            Post(reply);
        }

        private async Task<object> HandleRequest(string op, Dictionary<string, object> args)
        {
            string id = Json.Str(args, "id");
            switch (op)
            {
                case "env": return await EnvironmentStatus();
                case "list": return store.List();
                case "get": return store.Load(id);
                case "create":
                    {
                        Busy();
                        var p = StudioProject.New(Json.Str(args, "idea"), Json.Str(args, "genre"), (int)Json.Num(args, "seconds"), Json.Str(args, "model"), Json.Str(args, "aspect"));
                        store.Save(p);
                        jobs.Log("studio_project_created", "id", Json.Str(p, "id"));
                        string start = Json.Str(args, "start");
                        if (start == "all" || start == "script") Start(Json.Str(p, "id"), start);
                        return p;
                    }
                case "update":
                    {
                        if (runningId == id) throw new InvalidOperationException("Wait for the current step to finish or stop it first.");
                        var p = store.Load(id);
                        StudioEdits.Apply(p, Json.Obj(Json.Get(args, "patch")));
                        store.Save(p);
                        return p;
                    }
                case "run":
                    {
                        Busy();
                        store.Load(id);
                        string stage = Json.Str(args, "stage") ?? "all";
                        if (stage != "all" && Array.IndexOf(StudioVocabulary.Stages, stage) < 0) throw new ArgumentException("Unknown step.");
                        Start(id, stage);
                        return true;
                    }
                case "cancel":
                    if (running != null) running.Cancel();
                    return true;
                case "trash":
                    {
                        if (runningId == id) throw new InvalidOperationException("Stop the current step first.");
                        store.Trash(id);
                        jobs.Log("studio_project_trashed", "id", id);
                        return true;
                    }
                case "reveal":
                    Process.Start(new ProcessStartInfo("explorer.exe", Contribution.QuoteArg(store.Dir(id))) { UseShellExecute = false });
                    return true;
                case "openBlend":
                    {
                        string blend = Path.Combine(store.Dir(id), "master.blend");
                        if (!File.Exists(blend)) throw new FileNotFoundException("Build the scene first.");
                        StudioBlender.Install blender = StudioBlender.Locate();
                        if (blender == null) throw new InvalidOperationException("Blender is not installed.");
                        Process.Start(new ProcessStartInfo(blender.Path, Contribution.QuoteArg(blend)) { UseShellExecute = false, WorkingDirectory = store.Dir(id) });
                        return true;
                    }
                case "openVideo":
                    {
                        string video = store.Media(id, "drama.mp4");
                        if (!File.Exists(video)) throw new FileNotFoundException("Render the video first.");
                        Process.Start(new ProcessStartInfo(video) { UseShellExecute = true });
                        return true;
                    }
                case "productions":
                    return StudioProductions.List(StudioProductions.Root());
                case "openProduction":
                    {
                        string file = StudioProductions.Resolve(StudioProductions.Root(), Json.Str(args, "production"), Json.Str(args, "name"));
                        if (file.EndsWith(".blend", StringComparison.OrdinalIgnoreCase))
                        {
                            StudioBlender.Install blender = StudioBlender.Locate();
                            if (blender == null) throw new InvalidOperationException("Blender is not installed.");
                            Process.Start(new ProcessStartInfo(blender.Path, Contribution.QuoteArg(file)) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(file) });
                        }
                        else
                        {
                            Process.Start(new ProcessStartInfo(file) { UseShellExecute = true });
                        }
                        jobs.Log("studio_production_opened", "file", Path.GetFileName(file));
                        return true;
                    }
                case "coreStatus": return await Task.Run(delegate { return CoreStatus(); });
                case "coreSubmit": return await Task.Run(delegate { return CoreSubmit(args); });
                case "coreRetake": return await Task.Run(delegate { return CoreRetake(args); });
                case "coreJob": return await Task.Run(delegate { return CoreJob(Json.Str(args, "job")); });
                case "coreCancel":
                    {
                        string job = CoreJobArg(args);
                        return await Task.Run(delegate { return StudioCore.Request(CoreProfile(), "POST", "/v1/production/tools/core.production.job.cancel", new Dictionary<string, object> { { "job_id", job }, { "reason", "canceled in Creator Suite" } }, 15000); });
                    }
                case "coreOpen":
                case "coreReveal":
                    {
                        string job = CoreJobArg(args), file;
                        lock (corePreviews) corePreviews.TryGetValue(job, out file);
                        if (file == null || !File.Exists(file)) throw new FileNotFoundException("That job has no verified preview on this PC yet.");
                        if (op == "coreOpen") Process.Start(new ProcessStartInfo(file) { UseShellExecute = true });
                        else Process.Start(new ProcessStartInfo("explorer.exe", "/select," + Contribution.QuoteArg(file)) { UseShellExecute = false });
                        jobs.Log("studio_core_preview_opened", "job", job);
                        return true;
                    }
                case "openRoom":
                    if (!StudioProductions.RoomRunning())
                        throw new InvalidOperationException("The Ultimate Studio room is not running. Start it on this PC with room_server.py (see studio/production/ultimate/README.md).");
                    Process.Start(new ProcessStartInfo(StudioProductions.RoomDirector) { UseShellExecute = true });
                    return true;
                default:
                    throw new ArgumentException("Unknown request.");
            }
        }

        private StudioCore.Profile CoreProfile()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return StudioCore.Load(StudioCore.RunDir(local, Path.GetTempPath()));
        }

        private string CoreLedger() { return Path.Combine(jobs.Root, "studio-core-jobs.json"); }

        private static string CoreJobArg(Dictionary<string, object> args)
        {
            string job = Json.Str(args, "job");
            if (!StudioCore.IsJobId(job)) throw new ArgumentException("Unknown job.");
            return job;
        }

        private static Dictionary<string, object> CoreFailure(StudioCore.CoreError ex)
        {
            string state = ex.Status == 401 || ex.Status == 403 ? "denied" : ex.Status == 0 ? "offline" : "error";
            return new Dictionary<string, object> { { "state", state }, { "error", ex.Message }, { "status", (double)ex.Status } };
        }

        // Connection, the project Core knows (shots, approved sequences) and the jobs submitted from here.
        private object CoreStatus()
        {
            StudioCore.Profile p = CoreProfile();
            var result = new Dictionary<string, object> { { "profile", p.Name }, { "run_dir", p.RunDir }, { "api", p.Api }, { "client", StudioCore.Client } };
            if (!p.Ready) { result["state"] = "offline"; result["error"] = p.Error; result["jobs"] = new List<object>(); return result; }
            result["jobs"] = StudioCore.Ledger(CoreLedger(), p);
            try
            {
                result["project"] = StudioCore.Request(p, "POST", "/v1/production/tools/core.production.project.get", new Dictionary<string, object> { { "project_id", p.Project } }, 10000);
                result["state"] = "connected";
            }
            catch (StudioCore.CoreError ex) { foreach (var kv in CoreFailure(ex)) result[kv.Key] = kv.Value; }
            return result;
        }

        private object CoreSubmit(Dictionary<string, object> args)
        {
            StudioCore.Profile p = CoreProfile();
            object project = StudioCore.Request(p, "POST", "/v1/production/tools/core.production.project.get", new Dictionary<string, object> { { "project_id", p.Project } }, 10000);
            var manifest = StudioCore.SequenceManifest(project, Json.Str(args, "shot"), Json.Str(args, "asset"), (int)Json.Num(args, "width"), (int)Json.Num(args, "height"), Json.Str(args, "note"));
            object result = StudioCore.Request(p, "POST", "/v1/production/tools/core.production.render.submit", new Dictionary<string, object> { { "manifest", manifest } }, 20000);
            CoreRemember(p, Json.Get(result, "job"), null);
            return result;
        }

        private object CoreRetake(Dictionary<string, object> args)
        {
            string job = CoreJobArg(args);
            string note = StudioCore.Clip(Json.Str(args, "note"), 400);
            if (string.IsNullOrEmpty(note)) throw new ArgumentException("Say what changes in this retake.");
            StudioCore.Profile p = CoreProfile();
            object result = StudioCore.Request(p, "POST", "/v1/production/tools/core.production.render.submit",
                new Dictionary<string, object> { { "retake_of", job }, { "changes", new Dictionary<string, object> { { "note", note } } } }, 20000);
            CoreRemember(p, Json.Get(result, "job"), job);
            return result;
        }

        private void CoreRemember(StudioCore.Profile p, object job, string retakeOf)
        {
            string id = Json.Str(job, "id");
            if (!StudioCore.IsJobId(id)) return;
            StudioCore.Remember(CoreLedger(), p, new Dictionary<string, object>
            {
                { "id", id }, { "project_id", Json.Str(job, "project_id") }, { "shot_id", Json.Str(job, "shot_id") }, { "take", Json.Get(job, "take") },
                { "retake_of", retakeOf }, { "submitted_at", DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture) },
            });
            jobs.Log("studio_core_submitted", "job", id);
        }

        private object CoreJob(string jobId)
        {
            if (!StudioCore.IsJobId(jobId)) throw new ArgumentException("Unknown job.");
            StudioCore.Profile p = CoreProfile();
            object read;
            try { read = StudioCore.Request(p, "GET", "/v1/production/jobs/" + jobId, null, 10000); }
            catch (StudioCore.CoreError ex) { return CoreFailure(ex); }
            object job = Json.Get(read, "job") ?? read;
            var result = new Dictionary<string, object> { { "state", "connected" }, { "job", job } };
            string root = StudioProductions.Root();
            if (Json.Str(job, "status") == "succeeded")
            {
                string file;
                lock (corePreviews) corePreviews.TryGetValue(jobId, out file);
                if (file == null)
                {
                    file = StudioCore.VerifiedPreview(job, root);
                    if (file != null) lock (corePreviews) corePreviews[jobId] = file;
                }
                result["preview_url"] = file == null ? null : "/core-preview/" + jobId;
                result["preview_path"] = file;
                if (file == null) result["preview_error"] = "The preview on this PC is missing or is not the file the worker reported.";
            }
            result["logs"] = StudioCore.Logs(root, Json.Str(job, "project_id"), jobId, 6000);
            return result;
        }

        private void Busy()
        {
            if (running != null) throw new InvalidOperationException("Studio is already working on a drama. Wait for it to finish or stop it.");
        }

        private void Start(string id, string stage)
        {
            Busy();
            var cts = new CancellationTokenSource();
            running = cts;
            runningId = id;
            runningStage = stage == "all" ? null : stage;
            Post(new Dictionary<string, object> { { "type", "running" }, { "running", Running() } });
            Task.Run(async delegate
            {
                try
                {
                    // a stage-change callback keeps runningStage current for the page's step highlight
                    await pipeline.Run(id, stage, cts.Token, delegate(string s) { runningStage = s; Post(new Dictionary<string, object> { { "type", "running" }, { "running", Running() } }); });
                }
                catch (Exception ex) { jobs.Log("studio_run_error", "error", ex.Message); }
                finally
                {
                    BeginInvokeSafe(delegate
                    {
                        running = null; runningId = null; runningStage = null;
                        cts.Dispose();
                        Post(new Dictionary<string, object> { { "type", "running" }, { "running", null } });
                    });
                }
            });
        }

        private void BeginInvokeSafe(Action action)
        {
            if (IsDisposed) { action(); return; }
            try { BeginInvoke(action); } catch (InvalidOperationException) { action(); }
        }

        private Dictionary<string, object> Running()
        {
            if (runningId == null) return null;
            return new Dictionary<string, object> { { "id", runningId }, { "stage", runningStage } };
        }

        private async Task<Dictionary<string, object>> EnvironmentStatus()
        {
            var env = new Dictionary<string, object>();
            StudioBlender.Install blender = StudioBlender.Locate();
            env["blender"] = new Dictionary<string, object> { { "found", blender != null }, { "version", blender == null ? null : blender.Version } };
            OllamaStatus ollama = await LocalRuntime.ProbeOllama();
            env["ollama"] = new Dictionary<string, object> { { "reachable", ollama.Reachable }, { "models", ollama.Models.Select(m => (object)m.Name).ToList() } };
            env["voices"] = StudioVoices.Installed().Select(v => (object)new Dictionary<string, object> { { "name", v.Name }, { "gender", v.Gender }, { "culture", v.Culture } }).ToList();
            return new Dictionary<string, object> { { "env", env }, { "running", Running() } };
        }
    }
}
