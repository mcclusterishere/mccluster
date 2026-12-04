using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace McClusterDesktop
{
    // Creator Suite's side of a McCluster Core production job (docs/control-plane/PRODUCTION-PIPELINE.md →
    // "Creator Suite contract"): submit a shot, watch it, open the preview the worker verified. Today the only
    // profile is the loopback production staging on this PC (scripts/staging/production/serve.mjs): its run
    // folder holds staging.json and the owner token. The page never sees the token and never talks to Core;
    // every call goes through here, to http://127.0.0.1 only, as client "creator-suite". Nothing is uploaded and
    // nothing is written into a production: Core's worker writes renders, Studio only reads them.
    internal static class StudioCore
    {
        internal const string Client = "creator-suite";
        internal const string StagingSchema = "mccluster-production-staging/1";
        private static readonly Regex LoopbackApi = new Regex("^http://127\\.0\\.0\\.1:[0-9]{1,5}$");
        private static readonly Regex JobId = new Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");
        private static readonly Regex TokenPattern = new Regex("^[A-Za-z0-9._~+/=-]{16,512}$");
        private static readonly Regex Slug = new Regex("^[a-z0-9][a-z0-9-]{0,63}$");
        private static readonly Regex ShotSlug = new Regex("^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$");

        internal sealed class Profile
        {
            public string Name = "staging";
            public string RunDir;
            public string Api;
            public string Token;
            public string OrgId;
            public string StartedAt;
            public string Project;
            public string Error;
            public bool Ready { get { return Error == null; } }
        }

        internal sealed class CoreError : Exception
        {
            public readonly int Status;
            public readonly string Code;
            public CoreError(int status, string code, string message) : base(message) { Status = status; Code = code; }
        }

        internal static bool IsJobId(string id) { return id != null && JobId.IsMatch(id); }
        internal static bool IsLoopbackApi(string url) { return url != null && LoopbackApi.IsMatch(url); }

        // %LOCALAPPDATA%\McCluster\creator-suite-core.json may name another run folder: {"run_dir": "..."}.
        internal static string RunDir(string localAppData, string temp)
        {
            string config = Path.Combine(localAppData, "McCluster", "creator-suite-core.json");
            try
            {
                if (File.Exists(config))
                {
                    string dir = Json.Str(Json.Parse(File.ReadAllText(config)), "run_dir");
                    if (!string.IsNullOrEmpty(dir) && Path.IsPathRooted(dir)) return dir;
                }
            }
            catch (Exception) { }
            return Path.Combine(temp, "mcc-s31-staging");
        }

        internal static Profile Load(string runDir)
        {
            var p = new Profile { RunDir = runDir };
            string staging = Path.Combine(runDir, "staging.json");
            if (!File.Exists(staging)) { p.Error = "No production staging is running on this PC (no staging.json in " + runDir + ")."; return p; }
            object s;
            try { s = Json.Parse(File.ReadAllText(staging)); }
            catch (Exception) { p.Error = "staging.json could not be read."; return p; }
            if (Json.Str(s, "schema") != StagingSchema) { p.Error = "staging.json is not a production staging."; return p; }
            if (!(Json.Get(s, "production") is bool) || (bool)Json.Get(s, "production")) { p.Error = "That run folder does not describe a non-production staging."; return p; }
            if (Json.Get(s, "stopped_at") != null) { p.Error = "The production staging stopped at " + Json.Str(s, "stopped_at") + ". Start it again."; return p; }
            string api = Json.Str(Json.Get(s, "urls"), "production_api");
            if (!IsLoopbackApi(api)) { p.Error = "The staging production API is not on 127.0.0.1."; return p; }
            string token;
            try { token = File.ReadAllText(Path.Combine(runDir, "owner.token")).Trim(); }
            catch (Exception) { p.Error = "The staging owner token could not be read."; return p; }
            if (!TokenPattern.IsMatch(token)) { p.Error = "The staging owner token is not valid."; return p; }
            p.Api = api; p.Token = token;
            p.OrgId = Json.Str(s, "org_id");
            p.StartedAt = Json.Str(s, "started_at");
            p.Project = Json.Str(s, "project");
            return p;
        }

        internal static object Request(Profile p, string method, string route, object body, int timeoutMs)
        {
            if (p == null || !p.Ready) throw new CoreError(0, "CORE_OFFLINE", p == null ? "Core is not connected." : p.Error);
            if (!IsLoopbackApi(p.Api) || !route.StartsWith("/v1/production/", StringComparison.Ordinal)) throw new CoreError(0, "CORE_REFUSED", "Only the loopback production API is allowed.");
            var req = (HttpWebRequest)WebRequest.Create(p.Api + route);
            req.Method = method;
            req.Proxy = null;
            req.AllowAutoRedirect = false;
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.Headers["Authorization"] = "Bearer " + p.Token;
            req.Headers["X-McCluster-Client"] = Client;
            if (body != null)
            {
                byte[] bytes = Encoding.UTF8.GetBytes(Json.Compact(body));
                req.ContentType = "application/json";
                req.ContentLength = bytes.Length;
                using (Stream rs = req.GetRequestStream()) rs.Write(bytes, 0, bytes.Length);
            }
            else if (method == "POST") req.ContentLength = 0;
            try
            {
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    string text = reader.ReadToEnd();
                    return text.Length == 0 ? null : Json.Parse(text);
                }
            }
            catch (WebException ex)
            {
                var resp = ex.Response as HttpWebResponse;
                if (resp == null) throw new CoreError(0, "CORE_OFFLINE", "Core is not answering on " + p.Api + ".");
                string text = "";
                try { using (var reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) text = reader.ReadToEnd(); } catch (Exception) { }
                object parsed = null;
                try { parsed = Json.Parse(text); } catch (Exception) { }
                int status = (int)resp.StatusCode;
                string message = Json.Str(parsed, "error") ?? ("HTTP " + status.ToString(CultureInfo.InvariantCulture));
                if (status == 401 || status == 403) message = "Core refused this account (" + message + ").";
                throw new CoreError(status, Json.Str(parsed, "code"), message);
            }
        }

        // A sequence-mode render of one shot, built only from what Core approved: the project, a shot it knows and
        // an approved unreal_sequence asset whose sequence view lists that shot. The asset id is the sequence id.
        internal static Dictionary<string, object> SequenceManifest(object project, string shotId, string assetId, int width, int height, string note)
        {
            string projectId = Json.Str(Json.Get(project, "project"), "id");
            if (projectId == null || !Slug.IsMatch(projectId)) throw new ArgumentException("Unknown project.");
            if (shotId == null || !ShotSlug.IsMatch(shotId)) throw new ArgumentException("Unknown shot.");
            object shot = null;
            foreach (object s in Json.List(project, "shots") ?? new ArrayList()) if (Json.Str(s, "shot_id") == shotId) shot = s;
            if (shot == null) throw new ArgumentException("Core does not list shot " + shotId + " in this project.");
            object asset = null;
            foreach (object a in Json.List(project, "assets") ?? new ArrayList())
                if (Json.Str(a, "asset_id") == assetId && Json.Str(a, "kind") == "unreal_sequence" && Json.Get(a, "approved") is bool && (bool)Json.Get(a, "approved")) asset = a;
            if (asset == null) throw new ArgumentException("That Unreal sequence is not approved for this project.");
            object view = Json.Get(asset, "sequence");
            string unrealProject = Json.Str(view, "unreal_project_id");
            bool listed = false;
            foreach (object id in Json.List(view, "shot_ids") ?? new ArrayList()) if (Convert.ToString(id, CultureInfo.InvariantCulture) == shotId) listed = true;
            if (unrealProject == null || !listed || Json.Get(view, "frame_start") == null || Json.Get(view, "frame_end") == null)
                throw new ArgumentException("The approved sequence does not cover shot " + shotId + ".");
            int start = (int)Json.Num(view, "frame_start"), end = (int)Json.Num(view, "frame_end");
            int fps = (int)Json.Num(shot, "fps");
            if (fps <= 0) fps = 24;
            if (width < 16 || height < 16 || width > 7680 || height > 7680 || width % 2 != 0 || height % 2 != 0) throw new ArgumentException("Choose an even resolution.");
            double seconds = Math.Round((end - start + 1) / (double)fps, 3);
            var manifest = new Dictionary<string, object>
            {
                { "schema", "mccluster-shot-render/1" },
                { "project_id", projectId },
                { "episode", Json.Str(shot, "episode") ?? projectId },
                { "shot_id", shotId },
                { "take", 1.0 },
                { "engine", "unreal" },
                { "frames", new Dictionary<string, object> { { "start", (double)start }, { "end", (double)end }, { "fps", (double)fps } } },
                { "resolution", new Dictionary<string, object> { { "width", (double)width }, { "height", (double)height } } },
                { "unreal", new Dictionary<string, object> { { "project_id", unrealProject }, { "sequence_id", assetId } } },
                { "actors", new List<object>() },
                { "checks", new Dictionary<string, object> { { "expect_duration_s", seconds } } },
            };
            if (!string.IsNullOrEmpty(note)) manifest["note"] = Clip(note, 400);
            return manifest;
        }

        internal static string Clip(string s, int max)
        {
            if (s == null) return null;
            s = s.Trim();
            return s.Length <= max ? s : s.Substring(0, max);
        }

        // Jobs Creator Suite submitted to this staging run, so reopening Studio picks them up again. The staging
        // database lives in memory, so a ledger from an earlier run is set aside, not mixed in.
        internal static List<object> Ledger(string file, Profile p)
        {
            var rows = new List<object>();
            try
            {
                if (!File.Exists(file)) return rows;
                object doc = Json.Parse(File.ReadAllText(file));
                if (p == null || Json.Str(doc, "staging_started_at") != p.StartedAt) return rows;
                foreach (object r in Json.List(doc, "jobs") ?? new ArrayList()) if (IsJobId(Json.Str(r, "id"))) rows.Add(r);
            }
            catch (Exception) { }
            return rows;
        }

        internal static void Remember(string file, Profile p, Dictionary<string, object> row)
        {
            var rows = Ledger(file, p);
            foreach (object r in rows) if (Json.Str(r, "id") == Json.Str(row, "id")) return;
            rows.Insert(0, row);
            if (rows.Count > 200) rows.RemoveRange(200, rows.Count - 200);
            var doc = new Dictionary<string, object> { { "schema", "mccluster-creator-suite-core-jobs/1" }, { "staging_started_at", p.StartedAt }, { "api", p.Api }, { "jobs", rows } };
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            string tmp = file + ".tmp";
            File.WriteAllText(tmp, Json.Pretty(doc));
            if (File.Exists(file)) File.Replace(tmp, file, null); else File.Move(tmp, file);
        }

        // The preview a succeeded job reported, only when it is a file under a production on this PC and its bytes
        // are the sha256 the worker reported. The page then plays it from /core-preview/<job>.
        internal static string VerifiedPreview(object job, string productionsRoot)
        {
            object preview = Json.Get(job, "preview");
            string path = Json.Str(preview, "path"), sha = Json.Str(preview, "sha256");
            if (Json.Str(job, "status") != "succeeded" || path == null || sha == null || !Path.IsPathRooted(path)) return null;
            string full = Path.GetFullPath(path);
            string root = Path.GetFullPath(productionsRoot).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !full.EndsWith(".mp4", StringComparison.OrdinalIgnoreCase) || !File.Exists(full)) return null;
            if ((new FileInfo(full).Attributes & FileAttributes.ReparsePoint) != 0) return null;
            return string.Equals(Sha256(full), sha, StringComparison.OrdinalIgnoreCase) ? full : null;
        }

        internal static string Sha256(string file)
        {
            using (var sha = SHA256.Create())
            using (var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                byte[] h = sha.ComputeHash(fs);
                var sb = new StringBuilder(64);
                foreach (byte b in h) sb.Append(b.ToString("x2", CultureInfo.InvariantCulture));
                return sb.ToString();
            }
        }

        // The tail of a job's logs on this PC: <production>\jobs\<job id>\worker.log and unreal_render.log.
        internal static List<object> Logs(string productionsRoot, string projectId, string jobId, int maxBytes)
        {
            var list = new List<object>();
            if (projectId == null || !Slug.IsMatch(projectId) || !IsJobId(jobId)) return list;
            string dir = Path.Combine(productionsRoot, projectId, "jobs", jobId);
            foreach (string name in new[] { "worker.log", "unreal_render.log" })
            {
                string f = Path.Combine(dir, name);
                if (!File.Exists(f)) continue;
                list.Add(new Dictionary<string, object> { { "name", name }, { "path", f }, { "bytes", (double)new FileInfo(f).Length }, { "tail", Tail(f, maxBytes) } });
            }
            return list;
        }

        internal static string Tail(string file, int maxBytes)
        {
            using (var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                long start = Math.Max(0, fs.Length - maxBytes);
                fs.Position = start;
                var buf = new byte[fs.Length - start];
                int read = 0;
                while (read < buf.Length) { int n = fs.Read(buf, read, buf.Length - read); if (n <= 0) break; read += n; }
                string text = Encoding.UTF8.GetString(buf, 0, read);
                if (start > 0) { int nl = text.IndexOf('\n'); if (nl >= 0) text = text.Substring(nl + 1); }
                return text;
            }
        }
    }
}
