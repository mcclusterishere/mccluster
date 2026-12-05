using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text.RegularExpressions;

namespace McClusterDesktop
{
    // Ultimate Studio productions inside Creator Suite (the Studio window): directed episodes made on this PC with the
    // production tooling (desktop/windows/studio/production). Studio lists them and opens their finished MP4s and
    // editable .blend files. It never writes into a production and never uploads one; story records, songs and footage
    // stay in %LOCALAPPDATA%\McCluster\Productions.
    internal static class StudioProductions
    {
        internal const string RoomDirector = "http://127.0.0.1:8480/director";
        private static readonly Regex IdPattern = new Regex("^[a-z0-9][a-z0-9-]{0,63}$");
        private static readonly Regex FilePattern = new Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\\.(mp4|blend)$");

        internal static string Root(string localAppData)
        {
            return Path.Combine(localAppData, "McCluster", "Productions");
        }

        internal static string Root()
        {
            return Root(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
        }

        internal static List<object> List(string root)
        {
            var rows = new List<object>();
            if (!Directory.Exists(root)) return rows;
            foreach (string dir in Directory.GetDirectories(root))
            {
                string id = Path.GetFileName(dir);
                string episode = Path.Combine(dir, "episode.json");
                if (!IdPattern.IsMatch(id) || !File.Exists(episode)) continue;
                string title = id, status = "";
                try
                {
                    object ep = Json.Parse(File.ReadAllText(episode));
                    title = Json.Str(ep, "title") ?? id;
                    status = Json.Str(ep, "status") ?? "";
                }
                catch (Exception) { status = "episode.json could not be read"; }
                rows.Add(new Dictionary<string, object>
                {
                    { "id", id }, { "title", title }, { "status", status },
                    { "videos", Files(Path.Combine(dir, "renders"), ".mp4") },
                    { "blends", Files(Path.Combine(dir, "blend"), ".blend") },
                    { "takes", Count(Path.Combine(dir, "studio", "takes")) },
                });
            }
            return rows;
        }

        private static int Count(string dir)
        {
            return Directory.Exists(dir) ? Directory.GetDirectories(dir).Length : 0;
        }

        private static List<object> Files(string dir, string ext)
        {
            var list = new List<object>();
            if (!Directory.Exists(dir)) return list;
            var infos = new DirectoryInfo(dir).GetFiles("*" + ext);
            Array.Sort(infos, delegate(FileInfo a, FileInfo b) { return b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc); });
            foreach (FileInfo f in infos)
            {
                if (!FilePattern.IsMatch(f.Name) || f.Name.EndsWith(".part.mp4", StringComparison.OrdinalIgnoreCase)) continue;
                list.Add(new Dictionary<string, object>
                {
                    { "name", f.Name }, { "bytes", (double)f.Length },
                    { "modified", f.LastWriteTime.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture) },
                });
            }
            return list;
        }

        // A production file by id and plain name only: no separators, no traversal, only renders\*.mp4 or blend\*.blend.
        internal static string Resolve(string root, string id, string name)
        {
            if (id == null || !IdPattern.IsMatch(id)) throw new ArgumentException("Unknown production.");
            if (name == null || !FilePattern.IsMatch(name)) throw new ArgumentException("Unknown file.");
            string sub = name.EndsWith(".mp4", StringComparison.OrdinalIgnoreCase) ? "renders" : "blend";
            string full = Path.GetFullPath(Path.Combine(root, id, sub, name));
            string expect = Path.GetFullPath(Path.Combine(root, id, sub)) + Path.DirectorySeparatorChar;
            if (!full.StartsWith(expect, StringComparison.OrdinalIgnoreCase)) throw new ArgumentException("Unknown file.");
            if (!File.Exists(full)) throw new FileNotFoundException("That file is not in the production yet.");
            return full;
        }

        // The room runs as production tooling, not inside this app; Studio only opens its director page when it is up.
        internal static bool RoomRunning()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:8480/api/script");
                req.Timeout = 1500;
                req.Proxy = null;
                using (var resp = (HttpWebResponse)req.GetResponse()) return resp.StatusCode == HttpStatusCode.OK;
            }
            catch (WebException) { return false; }
        }
    }
}
