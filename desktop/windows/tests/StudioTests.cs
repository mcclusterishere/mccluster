using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using McClusterDesktop;

// Studio: script reading, coverage plan, timing, edits, project store, media serving rules and the shipped assets.
internal static class StudioTests
{
    private const string Answer = "Okay, I will write it.\n</think>\n{\"title\":\"The Ledger\",\"logline\":\"A sister's debt comes due.\",\"cast\":[" +
        "{\"name\":\"Nia\",\"look\":\"tired accountant\",\"voice\":\"female\",\"skin_tone\":\"brown\",\"hair\":\"black\"}," +
        "{\"name\":\"Theo\",\"look\":\"older brother\",\"voice\":\"male\",\"skin_tone\":\"purple\",\"hair\":\"brown\"}," +
        "{\"name\":\"Extra\",\"look\":\"x\",\"voice\":\"any\",\"skin_tone\":\"tan\",\"hair\":\"red\"}]," +
        "\"place\":{\"name\":\"Back office\",\"description\":\"cramped\",\"setting\":\"interior\",\"time_of_day\":\"night\",\"props\":[\"table\",\"spaceship\",\"lamp\",\"table\",\"cup\"]}," +
        "\"lines\":[{\"speaker\":\"Nia\",\"text\":\"You took the money.\",\"emotion\":\"angry\"}," +
        "{\"speaker\":\"THEO\",\"text\":\"I took it to save your sister.\",\"emotion\":\"sad\"}," +
        "{\"speaker\":\"Narrator\",\"text\":\"   \",\"emotion\":\"neutral\"}," +
        "{\"speaker\":\"Nia\",\"text\":\"She has been gone ten years.\",\"emotion\":\"surprised\"}," +
        "{\"speaker\":\"Ghost\",\"text\":\"That is what she wanted.\",\"emotion\":\"smug\"}]} trailing words";

    internal static void Run(Action<bool, string> assert)
    {
        Ids(assert);
        ScriptReading(assert);
        PlanAndTiming(assert);
        Edits(assert);
        StoreRoundTrip(assert);
        Media(assert);
        Assets(assert);
        BlenderArgs(assert);
        Productions(assert);
        CoreJobs(assert);
    }

    // Core production jobs: loopback staging only, a manifest built only from what Core approved, previews served
    // only when they are the worker's verified file under a production, logs only by id.
    private static void CoreJobs(Action<bool, string> assert)
    {
        assert(StudioCore.IsLoopbackApi("http://127.0.0.1:56488") && !StudioCore.IsLoopbackApi("https://127.0.0.1:1") && !StudioCore.IsLoopbackApi("http://localhost:1") &&
            !StudioCore.IsLoopbackApi("http://127.0.0.1:1/x") && !StudioCore.IsLoopbackApi("http://api.mccluster.org"), "Core is the loopback staging API only");
        assert(StudioCore.IsJobId("0b6f1c9e-2a8d-4c5b-9e7f-1a2b3c4d5e6f") && !StudioCore.IsJobId("../x") && !StudioCore.IsJobId(null), "job ids are uuids");

        string dir = Path.Combine(Path.GetTempPath(), "mcc-core-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(dir);
            string staging = Path.Combine(dir, "staging.json");
            Func<string, StudioCore.Profile> with = delegate(string json) { File.WriteAllText(staging, json); return StudioCore.Load(dir); };
            assert(!StudioCore.Load(dir).Ready, "no staging.json: offline");
            File.WriteAllText(Path.Combine(dir, "owner.token"), "tok_0123456789abcdef0123456789\r\n");
            string good = "{\"schema\":\"mccluster-production-staging/1\",\"production\":false,\"org_id\":\"o\",\"started_at\":\"2026-11-28T17:56:31.670Z\",\"project\":\"get-it-back\",\"urls\":{\"production_api\":\"http://127.0.0.1:56488\"}}";
            StudioCore.Profile p = with(good);
            assert(p.Ready && p.Api == "http://127.0.0.1:56488" && p.Token == "tok_0123456789abcdef0123456789" && p.Project == "get-it-back", "a running staging connects with its owner token");
            assert(!with(good.Replace("\"production\":false", "\"production\":true")).Ready, "a production profile is refused");
            assert(!with(good.Replace("\"production\":false,", "")).Ready, "a profile that does not say it is not production is refused");
            assert(!with(good.Replace("http://127.0.0.1:56488", "http://10.0.0.5:56488")).Ready, "a non-loopback API is refused");
            assert(!with(good.Replace("\"project\"", "\"stopped_at\":\"2026-11-28T18:00:00Z\",\"project\"")).Ready, "a stopped staging is offline");
            File.WriteAllText(Path.Combine(dir, "owner.token"), "short");
            assert(!with(good).Ready, "a malformed token is refused");
            File.WriteAllText(Path.Combine(dir, "owner.token"), "tok_0123456789abcdef0123456789");
            p = with(good);
            bool threw = false;
            try { StudioCore.Request(StudioCore.Load(Path.Combine(dir, "missing")), "GET", "/v1/production/jobs/x", null, 100); } catch (StudioCore.CoreError e) { threw = e.Code == "CORE_OFFLINE"; }
            assert(threw, "no profile, no request");
            threw = false;
            try { StudioCore.Request(p, "GET", "/v1/other", null, 100); } catch (StudioCore.CoreError e) { threw = e.Code == "CORE_REFUSED"; }
            assert(threw, "only production routes are called");

            object project = Json.Parse("{\"project\":{\"id\":\"get-it-back\"},\"shots\":[{\"shot_id\":\"s31\",\"episode\":\"get-it-back\",\"fps\":24},{\"shot_id\":\"s32\",\"fps\":24}]," +
                "\"assets\":[{\"asset_id\":\"s31-standin\",\"kind\":\"unreal_sequence\",\"approved\":true,\"sequence\":{\"unreal_project_id\":\"gib-s31-proof\",\"shot_ids\":[\"s31\"],\"frame_start\":0,\"frame_end\":119}}," +
                "{\"asset_id\":\"draft\",\"kind\":\"unreal_sequence\",\"approved\":false,\"sequence\":{\"unreal_project_id\":\"x\",\"shot_ids\":[\"s32\"],\"frame_start\":0,\"frame_end\":10}}]}");
            var m = StudioCore.SequenceManifest(project, "s31", "s31-standin", 720, 1280, " first take ");
            object back = Json.Parse(Json.Compact(m));
            assert(Json.Str(back, "schema") == "mccluster-shot-render/1" && Json.Str(back, "engine") == "unreal" && Json.Num(back, "take") == 1 &&
                Json.Num(Json.Get(back, "frames"), "start") == 0 && Json.Num(Json.Get(back, "frames"), "end") == 119 && Json.Num(Json.Get(back, "frames"), "fps") == 24 &&
                Json.Num(Json.Get(back, "resolution"), "width") == 720 && Json.Num(Json.Get(back, "resolution"), "height") == 1280 &&
                Json.Str(Json.Get(back, "unreal"), "project_id") == "gib-s31-proof" && Json.Str(Json.Get(back, "unreal"), "sequence_id") == "s31-standin" &&
                Json.Num(Json.Get(back, "checks"), "expect_duration_s") == 5 && Json.Str(back, "note") == "first take" && Json.Get(back, "source") == null,
                "the s31 manifest is the documented sequence-mode job: approved ids and range, no path, no master");
            string[] refusals = { "s32|draft", "s31|draft", "s99|s31-standin", "s32|s31-standin", "s31|nope", "../x|s31-standin" };
            foreach (string r in refusals)
            {
                threw = false;
                try { StudioCore.SequenceManifest(project, r.Split('|')[0], r.Split('|')[1], 720, 1280, null); } catch (ArgumentException) { threw = true; }
                assert(threw, "refused: " + r);
            }
            threw = false;
            try { StudioCore.SequenceManifest(project, "s31", "s31-standin", 721, 1280, null); } catch (ArgumentException) { threw = true; }
            assert(threw, "odd resolutions are refused");

            string prods = Path.Combine(dir, "Productions");
            string shotDir = Path.Combine(prods, "get-it-back", "renders", "unreal", "s31", "t001-x");
            Directory.CreateDirectory(shotDir);
            string mp4 = Path.Combine(shotDir, "s31_t001.mp4");
            File.WriteAllBytes(mp4, Encoding.ASCII.GetBytes("not really a video"));
            string sha = StudioCore.Sha256(mp4);
            Func<string, string, string, object> job = delegate(string status, string path, string hash)
            {
                return Json.Parse("{\"status\":\"" + status + "\",\"preview\":{\"path\":" + Json.Quote(path) + ",\"sha256\":\"" + hash + "\"}}");
            };
            assert(StudioCore.VerifiedPreview(job("succeeded", mp4, sha), prods) == Path.GetFullPath(mp4), "the worker's file under a production is served");
            assert(StudioCore.VerifiedPreview(job("succeeded", mp4, new string('0', 64)), prods) == null, "a file that is not the reported sha256 is refused");
            assert(StudioCore.VerifiedPreview(job("running", mp4, sha), prods) == null, "only a succeeded job has a preview");
            string outside = Path.Combine(dir, "elsewhere.mp4");
            File.Copy(mp4, outside);
            assert(StudioCore.VerifiedPreview(job("succeeded", outside, sha), prods) == null, "a file outside the productions is refused");
            assert(StudioCore.VerifiedPreview(job("succeeded", Path.Combine(prods, "..", "elsewhere.mp4"), sha), prods) == null, "traversal out of the productions is refused");

            string jid = "0b6f1c9e-2a8d-4c5b-9e7f-1a2b3c4d5e6f";
            string jobDir = Path.Combine(prods, "get-it-back", "jobs", jid);
            Directory.CreateDirectory(jobDir);
            File.WriteAllText(Path.Combine(jobDir, "worker.log"), new string('x', 9000) + "\nlast line\n");
            var logs = StudioCore.Logs(prods, "get-it-back", jid, 100);
            assert(logs.Count == 1 && Json.Str(logs[0], "tail").Contains("last line") && Json.Str(logs[0], "tail").Length < 120, "a job's log is its tail, by id");
            assert(StudioCore.Logs(prods, "..", jid, 100).Count == 0 && StudioCore.Logs(prods, "get-it-back", "..\\x", 100).Count == 0, "logs only by project and job id");

            string ledger = Path.Combine(dir, "jobs.json");
            StudioCore.Remember(ledger, p, new Dictionary<string, object> { { "id", jid }, { "shot_id", "s31" } });
            StudioCore.Remember(ledger, p, new Dictionary<string, object> { { "id", jid }, { "shot_id", "s31" } });
            assert(StudioCore.Ledger(ledger, p).Count == 1, "a job is remembered once");
            StudioCore.Profile next = with(good.Replace("17:56:31.670Z", "19:00:00.000Z"));
            assert(StudioCore.Ledger(ledger, next).Count == 0, "jobs from an earlier staging run are not mixed in");
        }
        finally { try { Directory.Delete(dir, true); } catch (Exception) { } }
    }

    // Ultimate Studio productions: listed from the productions folder, opened only by id + plain file name.
    private static void Productions(Action<bool, string> assert)
    {
        string root = Path.Combine(Path.GetTempPath(), "mcc-prod-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            string p = Path.Combine(root, "get-it-back-60");
            Directory.CreateDirectory(Path.Combine(p, "renders"));
            Directory.CreateDirectory(Path.Combine(p, "blend", "history"));
            Directory.CreateDirectory(Path.Combine(p, "studio", "takes", "t001_120000"));
            File.WriteAllText(Path.Combine(p, "episode.json"), "{\"title\":\"GET IT BACK (60)\",\"status\":\"animatic\"}");
            File.WriteAllText(Path.Combine(p, "renders", "get-it-back-60_720p.mp4"), "x");
            File.WriteAllText(Path.Combine(p, "renders", "get-it-back-60_720p.mp4.part.mp4"), "x");
            File.WriteAllText(Path.Combine(p, "blend", "get-it-back-60.blend"), "x");
            File.WriteAllText(Path.Combine(p, "blend", "history", "old.blend"), "x");
            Directory.CreateDirectory(Path.Combine(root, "Not A Production"));
            var rows = StudioProductions.List(root);
            assert(rows.Count == 1, "productions: only folders with an episode.json and a plain id are listed");
            var row = (Dictionary<string, object>)rows[0];
            assert((string)row["title"] == "GET IT BACK (60)", "productions: title read from episode.json");
            assert(((List<object>)row["videos"]).Count == 1, "productions: partial renders are not offered");
            assert(((List<object>)row["blends"]).Count == 1, "productions: blend history is not offered");
            assert((int)row["takes"] == 1, "productions: take count");
            assert(StudioProductions.Resolve(root, "get-it-back-60", "get-it-back-60_720p.mp4").EndsWith("renders\\get-it-back-60_720p.mp4"), "productions: mp4 resolves under renders");
            assert(StudioProductions.Resolve(root, "get-it-back-60", "get-it-back-60.blend").EndsWith("blend\\get-it-back-60.blend"), "productions: blend resolves under blend");
            var bad = new[] { new[] { "get-it-back-60", "..\\episode.json" }, new[] { "get-it-back-60", "history\\old.blend" }, new[] { "..", "x.mp4" },
                              new[] { "get-it-back-60", "evil.exe" }, new[] { "get-it-back-60", "missing.mp4" }, new[] { "Get It Back", "a.mp4" } };
            foreach (var b in bad)
            {
                bool refused = false;
                try { StudioProductions.Resolve(root, b[0], b[1]); }
                catch (ArgumentException) { refused = true; }
                catch (FileNotFoundException) { refused = true; }
                assert(refused, "productions: refuses " + b[0] + "/" + b[1]);
            }
        }
        finally { try { Directory.Delete(root, true); } catch (IOException) { } }
    }

    private static Dictionary<string, object> Fresh()
    {
        var p = StudioProject.New("A sister's debt comes due in a back office", "thriller", 45, "qwen3:4b", "vertical");
        StudioScript.Apply(p, StudioScript.ParseAnswer(Answer));
        p["shots"] = StudioPlanner.Plan(p);
        StudioPlanner.Time(p);
        return p;
    }

    private static void Ids(Action<bool, string> assert)
    {
        string id = StudioIds.NewProject();
        assert(StudioIds.IsProject(id) && id.Length == 15, "new project ids match sp_ + 12 hex");
        assert(!StudioIds.IsProject("sp_../../x") && !StudioIds.IsProject("SP_0123456789ab") && !StudioIds.IsProject(null), "project ids reject traversal, case and null");
        assert(StudioIds.IsMedia("drama.mp4") && StudioIds.IsMedia("shot_s01.png") && StudioIds.IsMedia("line_0a1b2c3d4e5f.wav"), "Studio's own file names are media");
        assert(!StudioIds.IsMedia("project.json") && !StudioIds.IsMedia("master.blend") && !StudioIds.IsMedia("..\\drama.mp4") && !StudioIds.IsMedia("_studio_scene.py") && !StudioIds.IsMedia("a/b.png"),
            "project data, scripts and paths are never served as media");
        bool threw = false;
        try { StudioProject.New("hi", "drama", 45, null, null); } catch (ArgumentException) { threw = true; }
        assert(threw, "an idea of a word or two is refused");
        var p = StudioProject.New("  two\u0007 rivals \n stuck   in an elevator ", "noir", 400, "m", "square");
        assert(Json.Str(p, "idea") == "two rivals stuck in an elevator", "the idea is cleaned to one line without control characters");
        assert(Json.Str(p, "genre") == "drama" && (int)p["target_seconds"] == 90 && Json.Str(p, "aspect") == "vertical", "unknown genre/aspect fall back and length is capped");
        assert(StudioVocabulary.Stages.All(s => StudioProject.StateOf(p, s) == "pending"), "a new project has four pending steps");
    }

    private static void ScriptReading(Action<bool, string> assert)
    {
        var p = Fresh();
        var cast = StudioProject.Items(p, "cast");
        assert(cast.Count == 2 && Json.Str(cast[0], "id") == "c1" && Json.Str(cast[1], "name") == "Theo", "exactly two cast, ids c1/c2, third dropped");
        assert(Json.Str(cast[1], "skin_tone") == "tan" && Json.Str(cast[0], "voice_hint") == "female", "out-of-vocabulary values fall back; hints kept");
        var place = Json.Obj(p["place"]);
        var props = ((IList)place["props"]).Cast<object>().Select(o => (string)o).ToList();
        assert(props.SequenceEqual(new[] { "table", "lamp", "cup" }), "props: unknown and duplicate dropped, order kept");
        var lines = StudioProject.Items(p, "lines");
        assert(lines.Count == 4, "blank lines are dropped");
        assert(Json.Str(lines[1], "speaker") == "c2", "speakers match names case-insensitively");
        assert(Json.Str(lines[3], "speaker") == "c2" && Json.Str(lines[3], "emotion") == "neutral", "an unknown speaker alternates and an unknown emotion is neutral");
        assert(Json.Str(lines[0], "id") == "l01" && Json.Str(lines[3], "id") == "l04", "lines get stable ids in order");
        bool threw = false;
        try { StudioScript.ParseAnswer("I cannot help with that."); } catch (InvalidDataException) { threw = true; }
        assert(threw, "an answer with no JSON object is a clear failure");
        threw = false;
        try { StudioScript.Apply(StudioProject.New("one character only please", "drama", 30, null, null), Json.Parse("{\"cast\":[{\"name\":\"Solo\"}],\"lines\":[]}")); } catch (InvalidDataException) { threw = true; }
        assert(threw, "a script with one character is refused");
        var request = StudioScript.Request(p);
        assert(Json.Str(request, "model") == "qwen3:4b" && (bool)request["think"] == false && (bool)request["stream"] == false && Convert.ToInt32(request["keep_alive"]) == 0,
            "the script request is non-streaming, think:false, and unloads the model afterwards");
        var schema = Json.Obj(request["format"]);
        assert(schema != null && ((IList)schema["required"]).Contains("lines") && ((IList)schema["required"]).Contains("cast"), "the request carries a JSON schema with required cast and lines");
        string json = Json.Compact(request);
        assert(json.IndexOf("http", StringComparison.OrdinalIgnoreCase) < 0, "the script request names no URL");
    }

    private static void PlanAndTiming(Action<bool, string> assert)
    {
        var p = Fresh();
        var shots = StudioProject.Items(p, "shots");
        var kinds = shots.Select(s => Json.Str(s, "kind")).ToList();
        assert(kinds.First() == "wide" && kinds.Last() == "outro", "coverage opens wide and closes wide");
        assert(kinds.SequenceEqual(new[] { "wide", "close", "reaction", "close", "reaction", "medium", "outro" }), "strong lines get close-ups and a listener reaction; neutral gets an over-shoulder: " + string.Join(",", kinds));
        assert(Json.Str(shots[2], "subject") == "c1", "the reaction is on the listener");
        assert(shots.Select(s => Json.Str(s, "id")).SequenceEqual(new[] { "s01", "s02", "s03", "s04", "s05", "s06", "s07" }), "shot ids are sequential");
        var lines = StudioProject.Items(p, "lines");
        assert((int)lines[0]["start_frame"] == 24, "the first line starts after a one-second lead");
        for (int i = 1; i < lines.Count; i++)
            assert((int)lines[i]["start_frame"] > (int)lines[i - 1]["end_frame"], "lines never overlap (" + i + ")");
        for (int i = 1; i < shots.Count; i++)
            assert((int)shots[i]["start_frame"] == (int)shots[i - 1]["end_frame"], "shots are contiguous (" + i + ")");
        assert((int)p["total_frames"] == (int)shots.Last()["end_frame"], "total frames is the end of the last shot");
        lines[0]["duration"] = 10.0;
        StudioPlanner.Time(p);
        assert((int)lines[0]["end_frame"] - (int)lines[0]["start_frame"] == 240, "a measured duration replaces the estimate");
        assert(StudioPlanner.Estimate("one two three four five six") > 2 && StudioPlanner.Estimate("") > 0, "the estimate grows with words and is never zero");
        // repeated strong lines cap reactions at three and merge repeated singles
        var q = StudioProject.New("many angry lines in a row here", "drama", 60, null, null);
        StudioScript.Apply(q, Json.Parse("{\"cast\":[{\"name\":\"A\"},{\"name\":\"B\"}],\"lines\":[" + string.Join(",", Enumerable.Range(0, 10).Select(i => "{\"speaker\":\"" + (i % 2 == 0 ? "A" : "B") + "\",\"text\":\"line " + i + "\",\"emotion\":\"angry\"}")) + "]}"));
        var qs = StudioPlanner.Plan(q).Select(o => Json.Str(o, "kind")).ToList();
        assert(qs.Count(k => k == "reaction") == 3, "at most three reactions");
        // the 4B model looped on a real run (2026-11-28): repeated lines from the model are dropped
        var r = StudioProject.New("a model that repeats its lines", "drama", 30, null, null);
        StudioScript.Apply(r, Json.Parse("{\"cast\":[{\"name\":\"Lena\",\"look\":\"20s, elegant, tear-stained dress\",\"voice\":\"any\"},{\"name\":\"Ethan\",\"look\":\"30s, sharp suit, nervous\",\"voice\":\"any\"}],\"lines\":[" +
            "{\"speaker\":\"Lena\",\"text\":\"You left me.\"},{\"speaker\":\"Ethan\",\"text\":\"I was her boyfriend.\"},{\"speaker\":\"Lena\",\"text\":\"You left me.\"},{\"speaker\":\"Ethan\",\"text\":\"i was her BOYFRIEND.\"},{\"speaker\":\"Lena\",\"text\":\"Get out.\"}]}"));
        assert(StudioProject.Items(r, "lines").Select(l => Json.Str(l, "text")).SequenceEqual(new[] { "You left me.", "I was her boyfriend.", "Get out." }), "lines the model repeats are dropped, case-insensitively");
        assert(Json.Str(StudioProject.CastById(r, "c1"), "voice_hint") == "female" && Json.Str(StudioProject.CastById(r, "c2"), "voice_hint") == "male", "with no voice from the model, the look decides");
        assert(StudioVoices.InferHint("a person") == "any" && StudioVoices.InferHint("her brother") == "any" && StudioVoices.InferHint("his fiancée, a nurse") == "female", "a tie stays any; accents fold");
    }

    private static void Edits(Action<bool, string> assert)
    {
        var p = Fresh();
        foreach (string s in StudioVocabulary.Stages) StudioProject.SetStage(p, s, "done", null);
        var lines = StudioProject.Items(p, "lines");
        foreach (var l in lines) { l["audio"] = StudioProject.AudioName(Json.Str(l, "text"), Json.Str(l, "speaker"), "v"); l["duration"] = 2.0; l["voiced_text"] = Json.Str(l, "text") + "|" + Json.Str(l, "speaker"); }
        var patch = new Dictionary<string, object>();
        var edited = lines.Select(l => (object)new Dictionary<string, object> { { "id", l["id"] }, { "speaker", l["speaker"] }, { "text", l["text"] }, { "emotion", l["emotion"] } }).ToList();
        ((Dictionary<string, object>)edited[1])["text"] = "I took it for her.";
        edited.Add(new Dictionary<string, object> { { "id", null }, { "speaker", "c1" }, { "text", "Then where is she?" }, { "emotion", "scared" } });
        patch["lines"] = edited;
        StudioEdits.Apply(p, patch);
        var after = StudioProject.Items(p, "lines");
        assert(after.Count == 5, "an added line is kept");
        assert(Json.Get(after[0], "audio") != null && Json.Get(after[1], "audio") == null && Json.Get(after[4], "audio") == null, "unchanged lines keep their take; edited and new lines lose it");
        assert(StudioProject.StateOf(p, "script") == "done" && StudioProject.StateOf(p, "voices") == "stale" && StudioProject.StateOf(p, "render") == "stale", "a line edit makes voices and later steps stale");
        foreach (string s in StudioVocabulary.Stages) StudioProject.SetStage(p, s, "done", null);
        StudioEdits.Apply(p, new Dictionary<string, object> { { "cast", new List<object> { new Dictionary<string, object> { { "id", "c1" }, { "color", "#112233" }, { "name", "  Nia\nRose " } } } } });
        assert(Json.Str(StudioProject.CastById(p, "c1"), "color") == "#112233" && Json.Str(StudioProject.CastById(p, "c1"), "name") == "Nia Rose", "cast colour and name change");
        assert(StudioProject.StateOf(p, "voices") == "done" && StudioProject.StateOf(p, "scene") == "stale", "a new look rebuilds the scene but keeps the voices");
        StudioEdits.Apply(p, new Dictionary<string, object> { { "cast", new List<object> { new Dictionary<string, object> { { "id", "c1" }, { "color", "red; background:url(x)" } } } } });
        assert(Json.Str(StudioProject.CastById(p, "c1"), "color") == "#112233", "a colour that is not #rrggbb is ignored");
        foreach (string s in StudioVocabulary.Stages) StudioProject.SetStage(p, s, "done", null);
        StudioEdits.Apply(p, new Dictionary<string, object> { { "quality", "final" } });
        assert(Json.Str(p, "quality") == "final" && StudioProject.StateOf(p, "scene") == "done" && StudioProject.StateOf(p, "render") == "stale", "quality only re-renders");
        bool threw = false;
        try { StudioEdits.Apply(p, new Dictionary<string, object> { { "lines", new List<object> { new Dictionary<string, object> { { "text", "only one" } } } } }); } catch (InvalidDataException) { threw = true; }
        assert(threw, "a script cut below two lines is refused");
        string a = StudioProject.AudioName("hi", "c1", "v"), b = StudioProject.AudioName("hi", "c2", "v");
        assert(a != b && StudioIds.IsMedia(a) && a == StudioProject.AudioName("hi", "c1", "v"), "take names are stable, per speaker, and servable");
    }

    private static void StoreRoundTrip(Action<bool, string> assert)
    {
        string root = Path.Combine(Path.GetTempPath(), "mcc-studio-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new StudioStore(root);
            var p = Fresh();
            store.Save(p);
            var loaded = store.Load(Json.Str(p, "id"));
            assert(Json.Str(loaded, "title") == "The Ledger" && StudioProject.Items(loaded, "lines").Count == 4, "a saved project loads back");
            StudioProject.Log(loaded, "script", "appended after load");
            ((IList)loaded["lines"]).Add(new Dictionary<string, object>());
            assert(true, "arrays of a loaded project accept appends");
            assert(!File.Exists(Path.Combine(store.Dir(Json.Str(p, "id")), "project.json.tmp")), "no temp file is left behind");
            var list = store.List();
            assert(list.Count == 1 && Json.Str(list[0], "title") == "The Ledger", "the list shows the project");
            Directory.CreateDirectory(Path.Combine(root, "not-a-project"));
            assert(store.List().Count == 1, "folders that are not projects are ignored");
            string moved = store.Trash(Json.Str(p, "id"));
            assert(Directory.Exists(moved) && moved.Contains("_trash") && store.List().Count == 0, "trash moves the folder aside instead of deleting it");
            bool threw = false;
            try { store.Dir("..\\..\\Windows"); } catch (ArgumentException) { threw = true; }
            assert(threw, "the store refuses a path as a project id");
        }
        finally { try { Directory.Delete(root, true); } catch (Exception) { } }
    }

    private static void Media(Action<bool, string> assert)
    {
        long s, e;
        assert(StudioMedia.Range("bytes=0-", 10000, 4096, out s, out e) && s == 0 && e == 4095, "an open range is capped to the chunk");
        assert(StudioMedia.Range("bytes=100-199", 10000, 4096, out s, out e) && s == 100 && e == 199, "a closed range is exact");
        assert(StudioMedia.Range("bytes=-500", 10000, 4096, out s, out e) && s == 9500 && e == 9999, "a suffix range reads the tail");
        assert(StudioMedia.Range("bytes=9990-20000", 10000, 4096, out s, out e) && e == 9999, "a range past the end is clipped");
        assert(!StudioMedia.Range("bytes=20000-", 10000, 4096, out s, out e) && !StudioMedia.Range("bytes=5-1", 10000, 4096, out s, out e) && !StudioMedia.Range("items=0-1", 10000, 4096, out s, out e) && !StudioMedia.Range(null, 10, 4, out s, out e),
            "unsatisfiable or foreign ranges fall back to the whole file");
        assert(StudioMedia.Mime("drama.mp4") == "video/mp4" && StudioMedia.Mime("x.wav") == "audio/wav" && StudioMedia.Mime("x.exe") == "application/octet-stream", "types by extension");
        string wav = Path.Combine(Path.GetTempPath(), "mcc-studio-" + Guid.NewGuid().ToString("N") + ".wav");
        try
        {
            using (var w = new BinaryWriter(File.Create(wav)))
            {
                int rate = 24000, bytes = rate * 2 * 3 / 2; // 1.5 s of 16-bit mono
                w.Write(Encoding.ASCII.GetBytes("RIFF")); w.Write(36 + 8 + bytes); w.Write(Encoding.ASCII.GetBytes("WAVE"));
                w.Write(Encoding.ASCII.GetBytes("fmt ")); w.Write(16); w.Write((short)1); w.Write((short)1); w.Write(rate); w.Write(rate * 2); w.Write((short)2); w.Write((short)16);
                w.Write(Encoding.ASCII.GetBytes("LIST")); w.Write(4); w.Write(Encoding.ASCII.GetBytes("INFO"));
                w.Write(Encoding.ASCII.GetBytes("data")); w.Write(bytes); w.Write(new byte[bytes]);
            }
            assert(Math.Abs(StudioVoices.WavSeconds(wav) - 1.5) < 0.001, "WAV duration from the header, skipping other chunks");
            File.WriteAllBytes(wav, Encoding.ASCII.GetBytes("not a wave file at all, just text padding....."));
            bool threw = false;
            try { StudioVoices.WavSeconds(wav); } catch (InvalidDataException) { threw = true; }
            assert(threw, "a file that is not WAV is refused");
            File.WriteAllBytes(wav, Encoding.ASCII.GetBytes("....ftypisom....moov....trak....mp4a....").Concat(new byte[64]).ToArray());
            assert(StudioMedia.Mp4HasAudio(wav), "an mp4a sample entry is detected");
            File.WriteAllBytes(wav, new byte[2048]);
            assert(!StudioMedia.Mp4HasAudio(wav), "no mp4a, no audio");
        }
        finally { try { File.Delete(wav); } catch (Exception) { } }
        string ssml = StudioVoices.Ssml("Voice \"A\"", "Tom & <Jerry>", "angry", "+0%");
        assert(ssml.Contains("Tom &amp; &lt;Jerry&gt;") && ssml.Contains("&quot;A&quot;") && ssml.Contains("rate=\"+12%\""), "speech text and voice names are escaped; emotion sets the rate");
        var voices = new List<StudioVoices.Voice> { new StudioVoices.Voice { Name = "M", Gender = "male" }, new StudioVoices.Voice { Name = "F", Gender = "female" } };
        var p = Fresh();
        StudioVoices.Assign(p, voices);
        assert(Json.Str(StudioProject.CastById(p, "c1"), "voice") == "F" && Json.Str(StudioProject.CastById(p, "c2"), "voice") == "M", "voices follow the script's hints");
        var one = new List<StudioVoices.Voice> { new StudioVoices.Voice { Name = "Only", Gender = "female" } };
        var q = Fresh();
        StudioVoices.Assign(q, one);
        assert(Json.Str(StudioProject.CastById(q, "c2"), "voice") == "Only" && Json.Str(StudioProject.CastById(q, "c2"), "pitch") != Json.Str(StudioProject.CastById(q, "c1"), "pitch"), "one installed voice: the second character gets another pitch");
    }

    private static void Assets(Action<bool, string> assert)
    {
        foreach (string name in new[] { "index.html", "studio.css", "studio.js", "build_scene.py" })
            assert(StudioAssets.Text(name).Length > 100, "asset shipped in the exe: " + name);
        string html = StudioAssets.Text("index.html");
        assert(!html.Contains("<script>") && !html.Contains("style=") && !html.Contains("http"), "the page has no inline script or style and loads nothing remote");
        string js = StudioAssets.Text("studio.js");
        assert(!js.Contains("fetch(") && !js.Contains("XMLHttpRequest") && !js.Contains("innerHTML") && !js.Contains("eval("), "the page script makes no network calls and writes no HTML strings");
        string css = StudioAssets.Text("studio.css");
        assert(!css.Contains("max-width:") || !System.Text.RegularExpressions.Regex.IsMatch(css, "@media[^{]*max-width"), "breakpoints only add (min-width queries)");
        assert(!System.Text.RegularExpressions.Regex.IsMatch(css, "[^(,] 1fr|repeat\\(\\d+, 1fr\\)"), "grid tracks use minmax(0, 1fr), never a bare 1fr");
        assert(css.Contains("max(16px"), "form controls are at least 16px");
        string py = StudioAssets.Text("build_scene.py");
        assert(!py.Contains("urllib") && !py.Contains("requests") && !py.Contains("socket") && !py.Contains("subprocess"), "the Blender builder opens no network or processes");
        assert(StudioForm_IsStudio("https://studio.equitynet.invalid/") && !StudioForm_IsStudio("https://studio.equitynet.invalid:444/") && !StudioForm_IsStudio("http://studio.equitynet.invalid/") && !StudioForm_IsStudio("https://mccluster.org/") && !StudioForm_IsStudio("https://studio.equitynet.invalid.evil.com/"),
            "only the Studio origin is Studio");
    }

    // StudioForm needs WebView2, which the test build does not reference; this mirrors its origin rule exactly.
    private static bool StudioForm_IsStudio(string uri)
    {
        Uri u;
        return Uri.TryCreate(uri, UriKind.Absolute, out u) && u.Scheme == Uri.UriSchemeHttps && string.Equals(u.Host, "studio.equitynet.invalid", StringComparison.OrdinalIgnoreCase) && u.IsDefaultPort;
    }

    private static void BlenderArgs(Action<bool, string> assert)
    {
        string a = StudioBlender.Arguments(@"C:\Users\Me\AppData\Local\McClusterDesktop\studio\sp_0123456789ab\_studio_scene.py", "build", @"C:\Users\Me Two\studio\sp_0123456789ab");
        assert(a.StartsWith("-b --factory-startup", StringComparison.Ordinal) && a.Contains(" -- build \"C:\\Users\\Me Two\\studio\\sp_0123456789ab\""), "Blender runs headless, factory settings, with the folder quoted: " + a);
        assert(StudioBlender.ParseVersion("Blender 5.3").Equals(new Version(5, 3)) && StudioBlender.ParseVersion("Blender") == null, "the version comes from the install folder name");
        var done = StudioProject.New("a finished project to check", "drama", 30, null, null);
        assert(StudioPipeline.Next(done) == "script", "the first unfinished step is next");
        foreach (string s in StudioVocabulary.Stages) StudioProject.SetStage(done, s, "done", null);
        assert(StudioPipeline.Next(done) == null, "nothing is next when all steps are done");
        StudioProject.SetStage(done, "scene", "stale", null);
        assert(StudioPipeline.Next(done) == "scene", "a stale step runs again");
    }
}
