using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Reflection;
using System.Speech.Synthesis;
using System.Speech.AudioFormat;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace McClusterDesktop
{
    // EquityNet Studio: an offline microdrama pipeline on this device.
    //   Script  - the local model on loopback Ollama writes title, cast, place and lines (JSON schema).
    //   Voices  - Windows' built-in offline speech voices record every line to WAV; durations are measured.
    //   Scene   - Blender (headless) builds the set, actors, cameras and audio into master.blend + GLB + stills.
    //   Render  - Blender renders master.blend (the owner may have edited it) to drama.mp4 with the dialogue.
    // Projects are device-local files under %LOCALAPPDATA%\McClusterDesktop\studio\<id>\. Nothing here calls a
    // hosted service; the only sockets are loopback Ollama.
    internal static class StudioIds
    {
        private static readonly Regex ProjectPattern = new Regex("^sp_[0-9a-f]{12}$", RegexOptions.CultureInvariant);
        private static readonly Regex MediaPattern = new Regex("^[a-z0-9][a-z0-9_-]{0,60}\\.(mp4|wav|png|glb)$", RegexOptions.CultureInvariant);

        internal static bool IsProject(string id) { return id != null && ProjectPattern.IsMatch(id); }
        internal static bool IsMedia(string name) { return name != null && MediaPattern.IsMatch(name); }

        internal static string NewProject()
        {
            return "sp_" + Guid.NewGuid().ToString("N").Substring(0, 12);
        }
    }

    internal static class StudioVocabulary
    {
        internal static readonly string[] Genres = { "drama", "comedy", "thriller", "romance", "mystery" };
        internal static readonly string[] Emotions = { "neutral", "happy", "sad", "angry", "scared", "surprised", "tender" };
        internal static readonly string[] StrongEmotions = { "sad", "angry", "scared", "surprised", "tender" };
        internal static readonly string[] Props = { "table", "chair", "sofa", "lamp", "door", "window", "bed", "counter", "plant", "bookshelf", "car", "bench", "streetlight", "tree", "phone", "cup", "box" };
        internal static readonly string[] Settings = { "interior", "exterior" };
        internal static readonly string[] Times = { "day", "night" };
        internal static readonly string[] VoiceHints = { "female", "male", "any" };
        internal static readonly string[] SkinTones = { "deep", "brown", "tan", "light" };
        internal static readonly string[] HairColors = { "black", "brown", "blonde", "red", "gray" };
        internal static readonly string[] Aspects = { "vertical", "wide" };
        internal static readonly string[] Qualities = { "preview", "final" };
        internal static readonly string[] CastColors = { "#e0795b", "#5b8fe0" };
        internal static readonly string[] Stages = { "script", "voices", "scene", "render" };

        internal static string Pick(string value, string[] allowed, string fallback)
        {
            if (value == null) return fallback;
            string v = value.Trim().ToLowerInvariant();
            foreach (string a in allowed) if (a == v) return a;
            return fallback;
        }
    }

    internal static class StudioText
    {
        // Plain single-line text: control characters removed, whitespace collapsed, length capped.
        internal static string Clean(object value, int max)
        {
            string s = value == null ? "" : Convert.ToString(value, CultureInfo.InvariantCulture);
            var sb = new StringBuilder(s.Length);
            bool space = false;
            foreach (char c in s)
            {
                if (char.IsWhiteSpace(c) || char.IsControl(c)) { space = sb.Length > 0; continue; }
                if (space) { sb.Append(' '); space = false; }
                sb.Append(c);
            }
            string r = sb.ToString();
            if (r.Length > max) r = r.Substring(0, max).TrimEnd();
            return r;
        }

        internal static bool IsColor(string value)
        {
            return value != null && Regex.IsMatch(value, "^#[0-9a-fA-F]{6}$", RegexOptions.CultureInvariant);
        }
    }

    // The project document (schema mccluster-studio-project/1) is plain JSON objects so it round-trips through
    // the page, Blender's Python and the in-box serializer without a mapping layer.
    internal static class StudioProject
    {
        internal const string Schema = "mccluster-studio-project/1";
        internal const int Fps = 24;
        internal const double LeadSeconds = 1.0;
        internal const double GapSeconds = 0.35;
        internal const double ReactionSeconds = 0.9;
        internal const double OutroSeconds = 1.6;

        internal static Dictionary<string, object> New(string idea, string genre, int seconds, string model, string aspect)
        {
            string cleanIdea = StudioText.Clean(idea, 600);
            if (cleanIdea.Length < 8) throw new ArgumentException("Describe the drama in at least a few words.");
            var p = new Dictionary<string, object>();
            p["schema"] = Schema;
            p["id"] = StudioIds.NewProject();
            p["created_at"] = JobStore.Now();
            p["updated_at"] = p["created_at"];
            p["idea"] = cleanIdea;
            p["genre"] = StudioVocabulary.Pick(genre, StudioVocabulary.Genres, "drama");
            p["target_seconds"] = Math.Max(20, Math.Min(90, seconds));
            p["model"] = StudioText.Clean(model, 120);
            p["aspect"] = StudioVocabulary.Pick(aspect, StudioVocabulary.Aspects, "vertical");
            p["quality"] = "preview";
            p["fps"] = Fps;
            p["title"] = "Untitled drama";
            p["logline"] = "";
            p["cast"] = new List<object>();
            p["lines"] = new List<object>();
            p["shots"] = new List<object>();
            p["outputs"] = new Dictionary<string, object>();
            var stages = new Dictionary<string, object>();
            foreach (string s in StudioVocabulary.Stages) stages[s] = Stage("pending", null);
            p["stages"] = stages;
            p["log"] = new List<object>();
            return p;
        }

        internal static Dictionary<string, object> Stage(string state, string detail)
        {
            var d = new Dictionary<string, object>();
            d["state"] = state;
            d["detail"] = detail;
            d["at"] = JobStore.Now();
            return d;
        }

        internal static List<Dictionary<string, object>> Items(Dictionary<string, object> p, string key)
        {
            var result = new List<Dictionary<string, object>>();
            IList list = Json.List(p, key);
            if (list != null) foreach (object o in list) { var d = Json.Obj(o); if (d != null) result.Add(d); }
            return result;
        }

        internal static void SetStage(Dictionary<string, object> p, string stage, string state, string detail)
        {
            var stages = Json.Obj(Json.Get(p, "stages"));
            if (stages == null) { stages = new Dictionary<string, object>(); p["stages"] = stages; }
            stages[stage] = Stage(state, detail);
        }

        // The in-box serializer reads arrays as fixed-size object[]; the pipeline appends to them, so a loaded
        // document is rebuilt with List<object> arrays and Dictionary objects all the way down.
        internal static object Mutable(object value)
        {
            var dict = value as IDictionary<string, object>;
            if (dict != null)
            {
                var d = new Dictionary<string, object>();
                foreach (var kv in dict) d[kv.Key] = Mutable(kv.Value);
                return d;
            }
            if (value is string || value == null) return value;
            var list = value as IList;
            if (list != null)
            {
                var l = new List<object>();
                foreach (object o in list) l.Add(Mutable(o));
                return l;
            }
            return value;
        }

        // A recording is named by what it says and who says it, so edits never overwrite another line's take.
        internal static string AudioName(string text, string speaker, string voice)
        {
            using (var sha = System.Security.Cryptography.SHA256.Create())
            {
                byte[] h = sha.ComputeHash(Encoding.UTF8.GetBytes((text ?? "") + "\n" + (speaker ?? "") + "\n" + (voice ?? "")));
                return "line_" + BitConverter.ToString(h, 0, 6).Replace("-", "").ToLowerInvariant() + ".wav";
            }
        }

        internal static string StateOf(Dictionary<string, object> p, string stage)
        {
            var s = Json.Obj(Json.Get(Json.Get(p, "stages"), stage));
            return s == null ? "pending" : (Json.Str(s, "state") ?? "pending");
        }

        // Every stage after `stage` is no longer true for the edited project.
        internal static void Invalidate(Dictionary<string, object> p, string fromStage)
        {
            int start = Array.IndexOf(StudioVocabulary.Stages, fromStage);
            for (int i = start; i < StudioVocabulary.Stages.Length; i++)
            {
                string s = StudioVocabulary.Stages[i];
                if (StateOf(p, s) == "done") SetStage(p, s, "stale", "Changed since this step ran.");
            }
        }

        internal static void Log(Dictionary<string, object> p, string stage, string text)
        {
            var log = Json.Get(p, "log") as IList;
            if (log == null) { log = new List<object>(); p["log"] = log; }
            var row = new Dictionary<string, object>();
            row["ts"] = JobStore.Now();
            row["stage"] = stage;
            row["text"] = StudioText.Clean(text, 400);
            log.Add(row);
            while (log.Count > 200) log.RemoveAt(0);
        }

        internal static Dictionary<string, object> CastById(Dictionary<string, object> p, string id)
        {
            foreach (var c in Items(p, "cast")) if (Json.Str(c, "id") == id) return c;
            return null;
        }

        internal static string Other(Dictionary<string, object> p, string castId)
        {
            foreach (var c in Items(p, "cast")) if (Json.Str(c, "id") != castId) return Json.Str(c, "id");
            return castId;
        }
    }

    // The script request and the strict reading of the model's answer.
    internal static class StudioScript
    {
        internal static Dictionary<string, object> Request(Dictionary<string, object> p)
        {
            int seconds = (int)Json.Num(p, "target_seconds");
            int lineCount = Math.Max(5, Math.Min(12, (int)Math.Round(seconds / 4.5)));
            string system =
                "You are McCluster, a screenwriter for vertical microdramas: short, punchy, emotional scenes for a phone screen. " +
                "Write exactly two characters in one place. Every line is spoken dialogue only, at most 20 words, no stage directions, " +
                "no narration, no parentheticals. Never repeat a line. Start in the middle of conflict, escalate, and end on a twist or a hook. " +
                "Give each character a voice of female or male, and describe their look in a few words. " +
                "Pick props only from the allowed list. Answer with JSON only.";
            string user =
                "Idea: " + Json.Str(p, "idea") + "\n" +
                "Genre: " + Json.Str(p, "genre") + "\n" +
                "Length: about " + seconds + " seconds, " + lineCount + " lines alternating between the two characters.\n" +
                "Allowed props: " + string.Join(", ", StudioVocabulary.Props) + ".\n" +
                "Emotions: " + string.Join(", ", StudioVocabulary.Emotions) + ".";
            var messages = new List<object>
            {
                new Dictionary<string, object> { { "role", "system" }, { "content", system } },
                new Dictionary<string, object> { { "role", "user" }, { "content", user } }
            };
            var options = new Dictionary<string, object> { { "temperature", 0.85 }, { "repeat_penalty", 1.18 }, { "num_predict", 2200 }, { "num_ctx", 4096 } };
            var body = new Dictionary<string, object>();
            body["model"] = Json.Str(p, "model");
            body["messages"] = messages;
            body["stream"] = false;
            body["think"] = false;
            body["format"] = Schema(lineCount);
            body["options"] = options;
            body["keep_alive"] = 0; // free the RAM for Blender as soon as the script is written
            return body;
        }

        private static Dictionary<string, object> Str(int max) { return new Dictionary<string, object> { { "type", "string" }, { "maxLength", max } }; }
        private static Dictionary<string, object> Enum(string[] values) { return new Dictionary<string, object> { { "type", "string" }, { "enum", values.Cast<object>().ToList() } }; }
        private static Dictionary<string, object> Obj(Dictionary<string, object> props)
        {
            return new Dictionary<string, object> { { "type", "object" }, { "properties", props }, { "required", props.Keys.Cast<object>().ToList() } };
        }

        internal static Dictionary<string, object> Schema(int lineCount)
        {
            var person = Obj(new Dictionary<string, object> {
                { "name", Str(40) }, { "look", Str(160) }, { "voice", Enum(StudioVocabulary.VoiceHints) },
                { "skin_tone", Enum(StudioVocabulary.SkinTones) }, { "hair", Enum(StudioVocabulary.HairColors) } });
            var place = Obj(new Dictionary<string, object> {
                { "name", Str(60) }, { "description", Str(240) }, { "setting", Enum(StudioVocabulary.Settings) },
                { "time_of_day", Enum(StudioVocabulary.Times) },
                { "props", new Dictionary<string, object> { { "type", "array" }, { "items", Enum(StudioVocabulary.Props) }, { "maxItems", 6 } } } });
            var line = Obj(new Dictionary<string, object> {
                { "speaker", Str(40) }, { "text", Str(200) }, { "emotion", Enum(StudioVocabulary.Emotions) } });
            return Obj(new Dictionary<string, object> {
                { "title", Str(60) }, { "logline", Str(200) },
                { "cast", new Dictionary<string, object> { { "type", "array" }, { "items", person }, { "minItems", 2 }, { "maxItems", 2 } } },
                { "place", place },
                { "lines", new Dictionary<string, object> { { "type", "array" }, { "items", line }, { "minItems", 4 }, { "maxItems", Math.Max(lineCount + 2, 6) } } } });
        }

        // The JSON object inside a model answer: leaked reasoning before </think> and any prose around the
        // outermost braces are dropped.
        internal static object ParseAnswer(string content)
        {
            int ignored;
            string text = ThinkTags.StripLeadingReasoning(content ?? "", out ignored);
            int open = text.IndexOf('{'), close = text.LastIndexOf('}');
            if (open < 0 || close <= open) throw new InvalidDataException("The model did not answer with a script (no JSON object).");
            try { return Json.Parse(text.Substring(open, close - open + 1)); }
            catch (Exception) { throw new InvalidDataException("The model's script was not valid JSON. Try again or pick another model."); }
        }

        // Reads the model's script into the project. Anything outside the vocabulary is replaced or dropped;
        // structure the pipeline cannot work without is a clear error.
        internal static void Apply(Dictionary<string, object> p, object answer)
        {
            var doc = Json.Obj(answer);
            if (doc == null) throw new InvalidDataException("The model's script was not a JSON object.");
            IList castIn = Json.List(doc, "cast");
            if (castIn == null || castIn.Count < 2) throw new InvalidDataException("The script needs two characters; the model returned " + (castIn == null ? 0 : castIn.Count) + ".");
            var cast = new List<object>();
            for (int i = 0; i < 2; i++)
            {
                var c = Json.Obj(castIn[i]) ?? new Dictionary<string, object>();
                string name = StudioText.Clean(Json.Get(c, "name"), 40);
                if (name.Length == 0) name = i == 0 ? "Ava" : "Marcus";
                var person = new Dictionary<string, object>();
                person["id"] = "c" + (i + 1);
                person["name"] = name;
                person["look"] = StudioText.Clean(Json.Get(c, "look"), 160);
                person["voice_hint"] = StudioVocabulary.Pick(Json.Str(c, "voice"), StudioVocabulary.VoiceHints, "any");
                if ((string)person["voice_hint"] == "any") person["voice_hint"] = StudioVoices.InferHint((string)person["look"]);
                person["skin_tone"] = StudioVocabulary.Pick(Json.Str(c, "skin_tone"), StudioVocabulary.SkinTones, i == 0 ? "brown" : "tan");
                person["hair"] = StudioVocabulary.Pick(Json.Str(c, "hair"), StudioVocabulary.HairColors, "black");
                person["color"] = StudioVocabulary.CastColors[i];
                person["voice"] = null;
                cast.Add(person);
            }
            if (string.Equals((string)((Dictionary<string, object>)cast[0])["name"], (string)((Dictionary<string, object>)cast[1])["name"], StringComparison.OrdinalIgnoreCase))
                ((Dictionary<string, object>)cast[1])["name"] = ((Dictionary<string, object>)cast[1])["name"] + " II";

            var placeIn = Json.Obj(Json.Get(doc, "place")) ?? new Dictionary<string, object>();
            var place = new Dictionary<string, object>();
            place["name"] = StudioText.Clean(Json.Get(placeIn, "name"), 60);
            if (((string)place["name"]).Length == 0) place["name"] = "The room";
            place["description"] = StudioText.Clean(Json.Get(placeIn, "description"), 240);
            place["setting"] = StudioVocabulary.Pick(Json.Str(placeIn, "setting"), StudioVocabulary.Settings, "interior");
            place["time_of_day"] = StudioVocabulary.Pick(Json.Str(placeIn, "time_of_day"), StudioVocabulary.Times, "night");
            var props = new List<object>();
            IList propsIn = Json.List(placeIn, "props");
            if (propsIn != null)
                foreach (object o in propsIn)
                {
                    string prop = StudioVocabulary.Pick(Convert.ToString(o, CultureInfo.InvariantCulture), StudioVocabulary.Props, null);
                    if (prop != null && !props.Contains(prop) && props.Count < 6) props.Add(prop);
                }
            place["props"] = props;

            p["cast"] = cast;
            p["place"] = place;
            p["title"] = StudioText.Clean(Json.Get(doc, "title"), 60);
            if (((string)p["title"]).Length == 0) p["title"] = "Untitled drama";
            p["logline"] = StudioText.Clean(Json.Get(doc, "logline"), 200);
            p["lines"] = NormalizeLines(p, Json.List(doc, "lines"), true);
        }

        // Lines from the model or from the page's editor. A speaker is matched by cast id or name; an unknown
        // speaker alternates. Empty lines are dropped; 2 to 16 lines are kept.
        internal static List<object> NormalizeLines(Dictionary<string, object> p, IList input, bool fromModel)
        {
            var cast = StudioProject.Items(p, "cast");
            if (cast.Count < 2) throw new InvalidDataException("Write the script first: the project has no cast.");
            var result = new List<object>();
            if (input != null)
                foreach (object o in input)
                {
                    var l = Json.Obj(o);
                    if (l == null) continue;
                    string text = StudioText.Clean(Json.Get(l, "text"), 220);
                    if (text.Length == 0) continue;
                    // small models loop: a line the model already wrote is dropped (the owner's own edits may repeat)
                    if (fromModel && result.Any(earlier => string.Equals(Json.Str(earlier, "text"), text, StringComparison.OrdinalIgnoreCase))) continue;
                    string who = StudioText.Clean(Json.Get(l, "speaker"), 40);
                    string speaker = null;
                    foreach (var c in cast)
                        if (string.Equals(Json.Str(c, "id"), who, StringComparison.OrdinalIgnoreCase) || string.Equals(Json.Str(c, "name"), who, StringComparison.OrdinalIgnoreCase))
                            speaker = Json.Str(c, "id");
                    if (speaker == null) speaker = result.Count % 2 == 0 ? "c1" : "c2";
                    var line = new Dictionary<string, object>();
                    line["id"] = "l" + (result.Count + 1).ToString("00", CultureInfo.InvariantCulture);
                    line["speaker"] = speaker;
                    line["text"] = text;
                    line["emotion"] = StudioVocabulary.Pick(Json.Str(l, "emotion"), StudioVocabulary.Emotions, "neutral");
                    // A line's recorded audio survives an edit only if its words and speaker did not change.
                    string oldAudio = fromModel ? null : Json.Str(l, "audio");
                    if (oldAudio != null && StudioIds.IsMedia(oldAudio) && Json.Str(l, "voiced_text") == text + "|" + speaker)
                    {
                        line["audio"] = oldAudio;
                        line["duration"] = Json.Num(l, "duration");
                        line["voiced_text"] = text + "|" + speaker;
                    }
                    result.Add(line);
                    if (result.Count == 16) break;
                }
            if (result.Count < 2) throw new InvalidDataException("A scene needs at least two spoken lines; the script had " + result.Count + ".");
            return result;
        }
    }

    // Coverage from the lines: an establishing wide, alternating singles on the speaker (close for a strong
    // emotion, over-the-shoulder medium otherwise), a listener reaction after up to three strong lines, and a
    // closing wide. Deterministic, so a re-plan of the same script gives the same cut.
    internal static class StudioPlanner
    {
        internal static List<object> Plan(Dictionary<string, object> p)
        {
            var lines = StudioProject.Items(p, "lines");
            var shots = new List<Dictionary<string, object>>();
            int reactions = 0;
            for (int i = 0; i < lines.Count; i++)
            {
                var line = lines[i];
                string speaker = Json.Str(line, "speaker");
                string emotion = Json.Str(line, "emotion") ?? "neutral";
                bool strong = StudioVocabulary.StrongEmotions.Contains(emotion);
                string kind = i == 0 ? "wide" : (strong ? "close" : "medium");
                string subject = kind == "wide" ? null : speaker;
                var last = shots.Count == 0 ? null : shots[shots.Count - 1];
                if (last != null && Json.Str(last, "kind") == kind && Json.Str(last, "subject") == subject && ((IList)last["line_ids"]).Count < 3)
                    ((IList)last["line_ids"]).Add(Json.Str(line, "id"));
                else
                    shots.Add(Shot(kind, subject, Json.Str(line, "id")));
                if (strong && i > 0 && i < lines.Count - 1 && reactions < 3)
                {
                    shots.Add(Shot("reaction", StudioProject.Other(p, speaker), null));
                    reactions++;
                }
            }
            shots.Add(Shot("outro", null, null));
            var result = new List<object>();
            for (int i = 0; i < shots.Count; i++) { shots[i]["id"] = "s" + (i + 1).ToString("00", CultureInfo.InvariantCulture); result.Add(shots[i]); }
            return result;
        }

        private static Dictionary<string, object> Shot(string kind, string subject, string lineId)
        {
            var s = new Dictionary<string, object>();
            s["id"] = null;
            s["kind"] = kind;
            s["subject"] = subject;
            s["line_ids"] = lineId == null ? new List<object>() : new List<object> { lineId };
            s["lens"] = kind == "wide" || kind == "outro" ? 24 : kind == "close" ? 70 : kind == "reaction" ? 60 : 45;
            return s;
        }

        // Frame timing from measured (or estimated) line durations. Lines play in order with a short gap; a
        // shot without lines holds for its own length. Writes start/end frames onto lines and shots.
        internal static int Time(Dictionary<string, object> p)
        {
            var lines = StudioProject.Items(p, "lines");
            var byId = new Dictionary<string, Dictionary<string, object>>();
            foreach (var l in lines) byId[Json.Str(l, "id")] = l;
            int fps = StudioProject.Fps;
            double t = 0;
            bool first = true;
            foreach (var s in StudioProject.Items(p, "shots"))
            {
                s["start_frame"] = Frame(t, fps);
                IList ids = Json.List(s, "line_ids");
                if (ids != null && ids.Count > 0)
                {
                    if (first) t += StudioProject.LeadSeconds;
                    foreach (object id in ids)
                    {
                        Dictionary<string, object> l;
                        if (!byId.TryGetValue(Convert.ToString(id, CultureInfo.InvariantCulture), out l)) continue;
                        double d = Json.Num(l, "duration");
                        if (d <= 0) d = Estimate(Json.Str(l, "text"));
                        l["start_frame"] = Frame(t, fps);
                        t += d;
                        l["end_frame"] = Frame(t, fps);
                        t += StudioProject.GapSeconds;
                    }
                }
                else t += Json.Str(s, "kind") == "outro" ? StudioProject.OutroSeconds : StudioProject.ReactionSeconds;
                first = false;
                s["end_frame"] = Frame(t, fps);
            }
            int total = Frame(t, fps);
            p["total_frames"] = total;
            p["duration_seconds"] = Math.Round(t, 2);
            return total;
        }

        internal static double Estimate(string text)
        {
            int words = string.IsNullOrWhiteSpace(text) ? 1 : text.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries).Length;
            return Math.Round(0.4 + words / 2.6, 2);
        }

        private static int Frame(double seconds, int fps) { return (int)Math.Round(seconds * fps); }
    }

    // Offline speech through the Windows voices installed for this user (SAPI). Two distinct voices when the
    // device has them; otherwise the same voice at two pitches.
    internal static class StudioVoices
    {
        internal sealed class Voice
        {
            internal string Name;
            internal string Gender;
            internal string Culture;
        }

        private static readonly string[] FemaleWords = { "woman", "women", "girl", "she", "her", "hers", "lady", "mother", "mom", "sister", "daughter", "wife", "bride", "aunt", "grandmother", "queen", "dress", "skirt", "gown", "heels", "fiancee", "girlfriend", "nurse" };
        private static readonly string[] MaleWords = { "man", "men", "boy", "he", "him", "his", "guy", "gentleman", "father", "dad", "brother", "son", "husband", "groom", "uncle", "grandfather", "king", "beard", "mustache", "tie", "suit", "fiance", "boyfriend" };

        // When the script gives no voice, the character's own description decides; a tie stays "any".
        internal static string InferHint(string look)
        {
            var words = System.Text.RegularExpressions.Regex.Split((look ?? "").ToLowerInvariant().Replace("é", "e"), "[^a-z]+");
            int f = words.Count(w => FemaleWords.Contains(w)), m = words.Count(w => MaleWords.Contains(w));
            return f > m ? "female" : m > f ? "male" : "any";
        }

        internal static List<Voice> Installed()
        {
            var result = new List<Voice>();
            try
            {
                using (var synth = new SpeechSynthesizer())
                    foreach (InstalledVoice v in synth.GetInstalledVoices())
                        if (v.Enabled) result.Add(new Voice { Name = v.VoiceInfo.Name, Gender = v.VoiceInfo.Gender.ToString().ToLowerInvariant(), Culture = v.VoiceInfo.Culture.Name });
            }
            catch (Exception) { }
            return result;
        }

        // Keeps a voice the owner picked if it is installed; otherwise matches the script's hint, then any
        // voice not used by the other character.
        internal static void Assign(Dictionary<string, object> p, List<Voice> voices)
        {
            var used = new List<string>();
            foreach (var c in StudioProject.Items(p, "cast"))
            {
                string chosen = Json.Str(c, "voice");
                if (chosen == null || !voices.Any(v => v.Name == chosen))
                {
                    string hint = Json.Str(c, "voice_hint") ?? "any";
                    Voice match = voices.FirstOrDefault(v => v.Gender == hint && !used.Contains(v.Name))
                        ?? voices.FirstOrDefault(v => !used.Contains(v.Name))
                        ?? voices.FirstOrDefault();
                    chosen = match == null ? null : match.Name;
                }
                c["voice"] = chosen;
                c["pitch"] = used.Contains(chosen) ? "+18%" : "+0%";
                if (chosen != null) used.Add(chosen);
            }
        }

        internal static string Ssml(string voice, string text, string emotion, string pitch)
        {
            string rate = emotion == "angry" ? "+12%" : emotion == "scared" ? "+8%" : emotion == "happy" ? "+5%" : emotion == "sad" ? "-12%" : emotion == "tender" ? "-8%" : "+0%";
            string esc = System.Security.SecurityElement.Escape(text ?? "");
            return "<speak version=\"1.0\" xmlns=\"http://www.w3.org/2001/10/synthesis\" xml:lang=\"en-US\"><voice name=\"" +
                System.Security.SecurityElement.Escape(voice ?? "") + "\"><prosody rate=\"" + rate + "\" pitch=\"" + (pitch ?? "+0%") + "\">" + esc + "</prosody></voice></speak>";
        }

        internal static void Record(string path, string voice, string text, string emotion, string pitch)
        {
            using (var synth = new SpeechSynthesizer())
            {
                synth.SetOutputToWaveFile(path, new SpeechAudioFormatInfo(24000, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
                synth.SpeakSsml(Ssml(voice, text, emotion, pitch));
                synth.SetOutputToNull();
            }
        }

        // PCM WAV duration from its own header: data bytes / byte rate.
        internal static double WavSeconds(string path)
        {
            using (var s = File.OpenRead(path))
            using (var r = new BinaryReader(s))
            {
                if (s.Length < 44 || Encoding.ASCII.GetString(r.ReadBytes(4)) != "RIFF") throw new InvalidDataException("not a RIFF file");
                r.ReadInt32();
                if (Encoding.ASCII.GetString(r.ReadBytes(4)) != "WAVE") throw new InvalidDataException("not a WAVE file");
                int byteRate = 0;
                while (s.Position + 8 <= s.Length)
                {
                    string id = Encoding.ASCII.GetString(r.ReadBytes(4));
                    int size = r.ReadInt32();
                    if (size < 0) throw new InvalidDataException("bad chunk size");
                    if (id == "fmt ") { r.ReadInt16(); r.ReadInt16(); r.ReadInt32(); byteRate = r.ReadInt32(); s.Position += size - 12; }
                    else if (id == "data") { if (byteRate <= 0) throw new InvalidDataException("data before fmt"); return Math.Round((double)Math.Min(size, s.Length - s.Position) / byteRate, 3); }
                    else s.Position += size + (size & 1);
                }
                throw new InvalidDataException("no data chunk");
            }
        }
    }

    internal static class StudioBlender
    {
        internal sealed class Install
        {
            internal string Path;
            internal string Version;
        }

        // MCCLUSTER_BLENDER (an explicit blender.exe), then the newest "Blender x.y" under the usual install roots.
        internal static Install Locate()
        {
            string forced = Environment.GetEnvironmentVariable("MCCLUSTER_BLENDER");
            if (!string.IsNullOrWhiteSpace(forced) && File.Exists(forced) && string.Equals(System.IO.Path.GetFileName(forced), "blender.exe", StringComparison.OrdinalIgnoreCase))
                return new Install { Path = forced, Version = "custom" };
            var roots = new[] {
                Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs") };
            Install best = null;
            Version bestVersion = null;
            foreach (string root in roots)
            {
                string foundation = System.IO.Path.Combine(root, "Blender Foundation");
                if (!Directory.Exists(foundation)) continue;
                foreach (string dir in Directory.GetDirectories(foundation, "Blender*"))
                {
                    string exe = System.IO.Path.Combine(dir, "blender.exe");
                    if (!File.Exists(exe)) continue;
                    Version v = ParseVersion(System.IO.Path.GetFileName(dir));
                    if (best == null || (v != null && (bestVersion == null || v > bestVersion))) { best = new Install { Path = exe, Version = v == null ? "unknown" : v.ToString() }; bestVersion = v; }
                }
            }
            return best;
        }

        internal static Version ParseVersion(string folder)
        {
            Match m = Regex.Match(folder ?? "", "(\\d+)\\.(\\d+)", RegexOptions.CultureInvariant);
            if (!m.Success) return null;
            return new Version(int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture), int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture));
        }

        internal static string Arguments(string script, string mode, string projectDir)
        {
            return "-b --factory-startup --python-exit-code 3 --python " + Contribution.QuoteArg(script) + " -- " + mode + " " + Contribution.QuoteArg(projectDir);
        }

        // Runs Blender headless; every STUDIO_* line from the script goes to onLine. Cancel kills the process.
        internal static async Task<int> Run(string blender, string arguments, Action<string> onLine, CancellationToken cancel)
        {
            var info = new ProcessStartInfo(blender, arguments);
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            var tail = new Queue<string>();
            using (var proc = new Process { StartInfo = info, EnableRaisingEvents = true })
            {
                var exited = new TaskCompletionSource<int>();
                proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (e.Data == null) return;
                    if (e.Data.StartsWith("STUDIO_", StringComparison.Ordinal)) onLine(e.Data);
                    lock (tail) { tail.Enqueue(e.Data); while (tail.Count > 30) tail.Dequeue(); }
                };
                proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e)
                {
                    if (e.Data == null) return;
                    lock (tail) { tail.Enqueue(e.Data); while (tail.Count > 30) tail.Dequeue(); }
                };
                proc.Exited += delegate { exited.TrySetResult(0); };
                proc.Start();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                using (cancel.Register(delegate { try { if (!proc.HasExited) proc.Kill(); } catch (Exception) { } }))
                    await exited.Task.ConfigureAwait(false);
                proc.WaitForExit();
                cancel.ThrowIfCancellationRequested();
                if (proc.ExitCode != 0)
                {
                    string last;
                    lock (tail) last = string.Join(" | ", tail.Where(l => l.IndexOf("Error", StringComparison.OrdinalIgnoreCase) >= 0 || l.StartsWith("STUDIO_ERROR", StringComparison.Ordinal)).Reverse().Take(3).Reverse());
                    throw new InvalidOperationException("Blender stopped with exit code " + proc.ExitCode + (last.Length > 0 ? ": " + StudioText.Clean(last, 300) : "."));
                }
                return proc.ExitCode;
            }
        }
    }

    // Device-local project files. Writes are atomic (temp file then replace); deletes move to _trash.
    internal sealed class StudioStore
    {
        internal readonly string Root;
        private readonly object gate = new object();

        internal StudioStore(string root)
        {
            Root = root;
            Directory.CreateDirectory(Root);
        }

        internal static StudioStore Default(JobStore jobs) { return new StudioStore(Path.Combine(jobs.Root, "studio")); }

        internal string Dir(string id)
        {
            if (!StudioIds.IsProject(id)) throw new ArgumentException("Unknown project.");
            return Path.Combine(Root, id);
        }

        internal string Media(string id, string name)
        {
            if (!StudioIds.IsMedia(name)) throw new ArgumentException("Unknown file.");
            return Path.Combine(Dir(id), name);
        }

        internal Dictionary<string, object> Load(string id)
        {
            string file = Path.Combine(Dir(id), "project.json");
            if (!File.Exists(file)) throw new FileNotFoundException("That project no longer exists.");
            lock (gate)
            {
                var p = Json.Obj(StudioProject.Mutable(Json.Parse(File.ReadAllText(file, Encoding.UTF8))));
                if (p == null || Json.Str(p, "schema") != StudioProject.Schema || Json.Str(p, "id") != id) throw new InvalidDataException("project.json is not a Studio project.");
                return p;
            }
        }

        internal void Save(Dictionary<string, object> p)
        {
            string id = Json.Str(p, "id");
            string dir = Dir(id);
            Directory.CreateDirectory(dir);
            p["updated_at"] = JobStore.Now();
            string file = Path.Combine(dir, "project.json");
            string temp = file + ".tmp";
            lock (gate)
            {
                File.WriteAllText(temp, Json.Pretty(p), new UTF8Encoding(false));
                if (File.Exists(file)) File.Replace(temp, file, null); else File.Move(temp, file);
            }
        }

        internal List<Dictionary<string, object>> List()
        {
            var result = new List<Dictionary<string, object>>();
            foreach (string dir in Directory.GetDirectories(Root))
            {
                string id = Path.GetFileName(dir);
                if (!StudioIds.IsProject(id)) continue;
                try
                {
                    var p = Load(id);
                    var row = new Dictionary<string, object>();
                    row["id"] = id;
                    row["title"] = Json.Str(p, "title");
                    row["logline"] = Json.Str(p, "logline");
                    row["genre"] = Json.Str(p, "genre");
                    row["aspect"] = Json.Str(p, "aspect");
                    row["updated_at"] = Json.Str(p, "updated_at");
                    row["render"] = StudioProject.StateOf(p, "render");
                    row["poster"] = File.Exists(Path.Combine(dir, "shot_s01.png")) ? "shot_s01.png" : null;
                    result.Add(row);
                }
                catch (Exception) { }
            }
            return result.OrderByDescending(r => Json.Str(r, "updated_at")).ToList();
        }

        internal string Trash(string id)
        {
            string dir = Dir(id);
            if (!Directory.Exists(dir)) throw new FileNotFoundException("That project no longer exists.");
            string trash = Path.Combine(Root, "_trash");
            Directory.CreateDirectory(trash);
            string target = Path.Combine(trash, id + "-" + DateTime.UtcNow.ToString("yyyyMMddHHmmss", CultureInfo.InvariantCulture));
            Directory.Move(dir, target);
            return target;
        }
    }

    // Runs the four stages against one project. One stage at a time per pipeline; every transition is saved
    // so a crash or a cancel leaves an accurate state and the next run starts from the first unfinished step.
    internal sealed class StudioPipeline
    {
        private static readonly HttpClient Http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false, UseCookies = false }) { Timeout = TimeSpan.FromMinutes(15) };
        private readonly StudioStore store;
        private readonly Action<Dictionary<string, object>> changed;
        private readonly Action<string, string, double> progress;
        internal Func<Task<OllamaStatus>> ProbeOllama = LocalRuntime.ProbeOllama;

        internal StudioPipeline(StudioStore store, Action<Dictionary<string, object>> changed, Action<string, string, double> progress)
        {
            this.store = store;
            this.changed = changed ?? delegate { };
            this.progress = progress ?? delegate { };
        }

        internal static string Next(Dictionary<string, object> p)
        {
            foreach (string s in StudioVocabulary.Stages) if (StudioProject.StateOf(p, s) != "done") return s;
            return null;
        }

        // Runs `stage`, or every unfinished stage in order when stage is "all".
        internal async Task<Dictionary<string, object>> Run(string id, string stage, CancellationToken cancel, Action<string> onStage = null)
        {
            var p = store.Load(id);
            if (onStage == null) onStage = delegate { };
            if (stage == "all")
            {
                string next;
                while ((next = Next(p)) != null)
                {
                    cancel.ThrowIfCancellationRequested();
                    onStage(next);
                    p = await RunOne(p, next, cancel).ConfigureAwait(false);
                    if (StudioProject.StateOf(p, next) != "done") break;
                }
                return p;
            }
            if (Array.IndexOf(StudioVocabulary.Stages, stage) < 0) throw new ArgumentException("Unknown step: " + stage);
            int index = Array.IndexOf(StudioVocabulary.Stages, stage);
            for (int i = 0; i < index; i++)
                if (StudioProject.StateOf(p, StudioVocabulary.Stages[i]) != "done")
                    throw new InvalidOperationException("Finish " + StudioVocabulary.Stages[i] + " first.");
            onStage(stage);
            return await RunOne(p, stage, cancel).ConfigureAwait(false);
        }

        private async Task<Dictionary<string, object>> RunOne(Dictionary<string, object> p, string stage, CancellationToken cancel)
        {
            var clock = Stopwatch.StartNew();
            StudioProject.SetStage(p, stage, "running", null);
            StudioProject.Log(p, stage, "Started.");
            store.Save(p);
            changed(p);
            progress(stage, "Starting…", 0);
            try
            {
                if (stage == "script") await Script(p, cancel).ConfigureAwait(false);
                else if (stage == "voices") Voices(p, cancel);
                else if (stage == "scene") await Blender(p, "build", cancel).ConfigureAwait(false);
                else await Blender(p, "render", cancel).ConfigureAwait(false);
                StudioProject.SetStage(p, stage, "done", "Finished in " + Seconds(clock.Elapsed) + ".");
                StudioProject.Log(p, stage, "Done in " + Seconds(clock.Elapsed) + ".");
                if (stage != "render") StudioProject.Invalidate(p, StudioVocabulary.Stages[Array.IndexOf(StudioVocabulary.Stages, stage) + 1]);
            }
            catch (OperationCanceledException)
            {
                StudioProject.SetStage(p, stage, "cancelled", "Stopped by you.");
                StudioProject.Log(p, stage, "Stopped.");
            }
            catch (Exception ex)
            {
                StudioProject.SetStage(p, stage, "failed", ex.Message);
                StudioProject.Log(p, stage, "Failed: " + ex.Message);
            }
            store.Save(p);
            changed(p);
            return p;
        }

        private static string Seconds(TimeSpan t) { return t.TotalSeconds < 90 ? Math.Round(t.TotalSeconds) + " s" : Math.Round(t.TotalMinutes, 1).ToString(CultureInfo.InvariantCulture) + " min"; }

        private async Task Script(Dictionary<string, object> p, CancellationToken cancel)
        {
            OllamaStatus ollama = await ProbeOllama().ConfigureAwait(false);
            if (!ollama.Reachable) throw new InvalidOperationException("Ollama is not running on this PC. Start Ollama, then write the script again.");
            string model = Json.Str(p, "model");
            if (string.IsNullOrWhiteSpace(model) || !ollama.Models.Any(m => string.Equals(m.Name, model, StringComparison.OrdinalIgnoreCase)))
            {
                OllamaModel pick = ollama.Models.FirstOrDefault(m => m.Name.StartsWith("qwen3:", StringComparison.OrdinalIgnoreCase)) ?? ollama.Models.OrderByDescending(m => m.SizeBytes).FirstOrDefault();
                if (pick == null) throw new InvalidOperationException("No local model is installed. Run: ollama pull qwen3:4b");
                p["model"] = pick.Name;
            }
            progress("script", "McCluster is writing with " + Json.Str(p, "model") + "…", 0.1);
            var body = StudioScript.Request(p);
            string text;
            using (var content = new StringContent(Json.Compact(body), Encoding.UTF8, "application/json"))
            using (HttpResponseMessage response = await Http.PostAsync(ollama.Url + "/api/chat", content, cancel).ConfigureAwait(false))
            {
                text = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                if (!response.IsSuccessStatusCode) throw new InvalidOperationException("Ollama refused the request (HTTP " + (int)response.StatusCode + ").");
            }
            object parsed = Json.Parse(text);
            string answer = Json.Str(Json.Get(parsed, "message"), "content");
            StudioScript.Apply(p, StudioScript.ParseAnswer(answer));
            p["shots"] = StudioPlanner.Plan(p);
            StudioPlanner.Time(p);
            var generation = new Dictionary<string, object>();
            generation["model"] = Json.Str(parsed, "model");
            generation["tokens"] = Json.Num(parsed, "eval_count");
            generation["runtime"] = "ollama " + ollama.Version + " on loopback";
            p["script_generation"] = generation;
        }

        private void Voices(Dictionary<string, object> p, CancellationToken cancel)
        {
            var voices = StudioVoices.Installed();
            if (voices.Count == 0) throw new InvalidOperationException("Windows has no speech voices installed for this user. Add one in Settings > Time & language > Speech.");
            StudioVoices.Assign(p, voices);
            var lines = StudioProject.Items(p, "lines");
            string dir = store.Dir(Json.Str(p, "id"));
            for (int i = 0; i < lines.Count; i++)
            {
                cancel.ThrowIfCancellationRequested();
                var l = lines[i];
                var c = StudioProject.CastById(p, Json.Str(l, "speaker"));
                string name = StudioProject.AudioName(Json.Str(l, "text"), Json.Str(l, "speaker"), Json.Str(c, "voice") + Json.Str(c, "pitch") + Json.Str(l, "emotion"));
                string path = Path.Combine(dir, name);
                if (Json.Str(l, "audio") == name && File.Exists(path) && Json.Num(l, "duration") > 0) continue; // unchanged take
                progress("voices", "Recording " + Json.Str(c, "name") + ": line " + (i + 1) + " of " + lines.Count, (double)i / lines.Count);
                StudioVoices.Record(path, Json.Str(c, "voice"), Json.Str(l, "text"), Json.Str(l, "emotion"), Json.Str(c, "pitch"));
                l["audio"] = name;
                l["duration"] = StudioVoices.WavSeconds(path);
                l["voiced_text"] = Json.Str(l, "text") + "|" + Json.Str(l, "speaker");
            }
            p["shots"] = StudioPlanner.Plan(p);
            StudioPlanner.Time(p);
        }

        private async Task Blender(Dictionary<string, object> p, string mode, CancellationToken cancel)
        {
            StudioBlender.Install blender = StudioBlender.Locate();
            if (blender == null) throw new InvalidOperationException("Blender is not installed. Install Blender 5.1 or newer from blender.org, then try again.");
            string dir = store.Dir(Json.Str(p, "id"));
            if (mode == "render" && !File.Exists(Path.Combine(dir, "master.blend"))) throw new InvalidOperationException("Build the scene first: master.blend is missing.");
            StudioPlanner.Time(p);
            store.Save(p);
            string script = Path.Combine(dir, "_studio_scene.py");
            File.WriteAllText(script, StudioAssets.Text("build_scene.py"), new UTF8Encoding(false));
            progress(mode == "build" ? "scene" : "render", mode == "build" ? "Blender is building the set, cast and cameras…" : "Blender is rendering…", 0.02);
            await StudioBlender.Run(blender.Path, StudioBlender.Arguments(script, mode, dir), delegate(string line)
            {
                // STUDIO_PROGRESS <done> <total> <text>
                string[] parts = line.Split(new[] { ' ' }, 4);
                if (parts[0] == "STUDIO_PROGRESS" && parts.Length >= 3)
                {
                    double done, total;
                    if (double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out done) && double.TryParse(parts[2], NumberStyles.Float, CultureInfo.InvariantCulture, out total) && total > 0)
                        progress(mode == "build" ? "scene" : "render", parts.Length > 3 ? parts[3] : "", Math.Min(1, done / total));
                }
            }, cancel).ConfigureAwait(false);
            var outputs = Json.Obj(Json.Get(p, "outputs")) ?? new Dictionary<string, object>();
            if (mode == "build")
            {
                outputs["blend"] = File.Exists(Path.Combine(dir, "master.blend")) ? "master.blend" : null;
                outputs["glb"] = File.Exists(Path.Combine(dir, "scene.glb")) ? "scene.glb" : null;
                var stills = new List<object>();
                foreach (var s in StudioProject.Items(p, "shots"))
                {
                    string still = "shot_" + Json.Str(s, "id") + ".png";
                    if (File.Exists(Path.Combine(dir, still))) { s["still"] = still; stills.Add(still); }
                }
                outputs["stills"] = stills;
                if (outputs["blend"] == null) throw new InvalidOperationException("Blender finished but wrote no master.blend.");
            }
            else
            {
                string video = Path.Combine(dir, "drama.mp4");
                if (!File.Exists(video) || new FileInfo(video).Length < 1024) throw new InvalidOperationException("Blender finished but wrote no drama.mp4.");
                outputs["video"] = "drama.mp4";
                outputs["video_bytes"] = new FileInfo(video).Length;
                outputs["video_has_audio"] = StudioMedia.Mp4HasAudio(video);
            }
            p["outputs"] = outputs;
        }
    }

    internal static class StudioMedia
    {
        // An AAC track shows up as an 'mp4a' sample entry inside the moov box. Reads at most the file's tail
        // and head (Blender writes moov at the end).
        internal static bool Mp4HasAudio(string path)
        {
            byte[] needle = Encoding.ASCII.GetBytes("mp4a");
            using (var s = File.OpenRead(path))
            {
                long window = Math.Min(s.Length, 4L * 1024 * 1024);
                foreach (long start in new[] { 0L, Math.Max(0, s.Length - window) })
                {
                    s.Position = start;
                    var buffer = new byte[window];
                    int read = s.Read(buffer, 0, buffer.Length);
                    for (int i = 0; i + 4 <= read; i++)
                        if (buffer[i] == needle[0] && buffer[i + 1] == needle[1] && buffer[i + 2] == needle[2] && buffer[i + 3] == needle[3]) return true;
                }
            }
            return false;
        }

        // A single "bytes=a-b" / "bytes=a-" / "bytes=-n" range clipped to the file and to maxChunk bytes.
        internal static bool Range(string header, long length, long maxChunk, out long start, out long end)
        {
            start = 0; end = length - 1;
            if (string.IsNullOrWhiteSpace(header) || length <= 0) return false;
            Match m = Regex.Match(header.Trim(), "^bytes=(\\d*)-(\\d*)$", RegexOptions.CultureInvariant);
            if (!m.Success || (m.Groups[1].Value.Length == 0 && m.Groups[2].Value.Length == 0)) return false;
            if (m.Groups[1].Value.Length == 0)
            {
                long suffix = long.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
                start = Math.Max(0, length - suffix);
            }
            else
            {
                start = long.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
                if (m.Groups[2].Value.Length > 0) end = Math.Min(length - 1, long.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture));
            }
            if (start >= length || start > end) return false;
            end = Math.Min(end, start + maxChunk - 1);
            return true;
        }

        internal static string Mime(string name)
        {
            string ext = Path.GetExtension(name ?? "").ToLowerInvariant();
            switch (ext)
            {
                case ".html": return "text/html; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".js": return "text/javascript; charset=utf-8";
                case ".png": return "image/png";
                case ".mp4": return "video/mp4";
                case ".wav": return "audio/wav";
                case ".glb": return "model/gltf-binary";
                case ".svg": return "image/svg+xml";
                default: return "application/octet-stream";
            }
        }
    }

    // The page, its stylesheet and script, and the Blender builder ship inside McCluster.exe as resources,
    // so the installed payload's file list does not change.
    internal static class StudioAssets
    {
        internal static readonly string[] Pages = { "index.html", "studio.css", "studio.js" };

        internal static Stream Open(string name)
        {
            return Assembly.GetExecutingAssembly().GetManifestResourceStream("studio/" + name);
        }

        internal static string Text(string name)
        {
            using (Stream s = Open(name))
            {
                if (s == null) throw new FileNotFoundException("Studio asset missing from this build: " + name);
                using (var r = new StreamReader(s, Encoding.UTF8)) return r.ReadToEnd();
            }
        }
    }

    // What the page may change in a project. Edits to cast or lines make later steps stale.
    internal static class StudioEdits
    {
        internal static void Apply(Dictionary<string, object> p, Dictionary<string, object> patch)
        {
            if (patch == null) throw new ArgumentException("Nothing to change.");
            if (patch.ContainsKey("title")) { string t = StudioText.Clean(patch["title"], 60); if (t.Length > 0) p["title"] = t; }
            if (patch.ContainsKey("logline")) p["logline"] = StudioText.Clean(patch["logline"], 200);
            if (patch.ContainsKey("aspect"))
            {
                string a = StudioVocabulary.Pick(Convert.ToString(patch["aspect"], CultureInfo.InvariantCulture), StudioVocabulary.Aspects, Json.Str(p, "aspect"));
                if (a != Json.Str(p, "aspect")) { p["aspect"] = a; StudioProject.Invalidate(p, "scene"); }
            }
            if (patch.ContainsKey("quality"))
            {
                string q = StudioVocabulary.Pick(Convert.ToString(patch["quality"], CultureInfo.InvariantCulture), StudioVocabulary.Qualities, "preview");
                if (q != Json.Str(p, "quality")) { p["quality"] = q; StudioProject.Invalidate(p, "render"); }
            }
            IList castPatch = Json.List(patch, "cast");
            if (castPatch != null)
            {
                bool voiceChanged = false, lookChanged = false;
                foreach (object o in castPatch)
                {
                    var cp = Json.Obj(o);
                    var c = cp == null ? null : StudioProject.CastById(p, Json.Str(cp, "id"));
                    if (c == null) continue;
                    if (cp.ContainsKey("name")) { string n = StudioText.Clean(cp["name"], 40); if (n.Length > 0) c["name"] = n; }
                    if (cp.ContainsKey("color") && StudioText.IsColor(Json.Str(cp, "color")) && Json.Str(cp, "color") != Json.Str(c, "color")) { c["color"] = Json.Str(cp, "color").ToLowerInvariant(); lookChanged = true; }
                    if (cp.ContainsKey("skin_tone")) { string v = StudioVocabulary.Pick(Json.Str(cp, "skin_tone"), StudioVocabulary.SkinTones, Json.Str(c, "skin_tone")); if (v != Json.Str(c, "skin_tone")) { c["skin_tone"] = v; lookChanged = true; } }
                    if (cp.ContainsKey("hair")) { string v = StudioVocabulary.Pick(Json.Str(cp, "hair"), StudioVocabulary.HairColors, Json.Str(c, "hair")); if (v != Json.Str(c, "hair")) { c["hair"] = v; lookChanged = true; } }
                    if (cp.ContainsKey("voice"))
                    {
                        string v = StudioText.Clean(cp["voice"], 120);
                        if (v.Length > 0 && v != Json.Str(c, "voice")) { c["voice"] = v; voiceChanged = true; }
                    }
                }
                if (voiceChanged)
                {
                    foreach (var l in StudioProject.Items(p, "lines")) l.Remove("voiced_text");
                    StudioProject.Invalidate(p, "voices");
                }
                else if (lookChanged) StudioProject.Invalidate(p, "scene");
            }
            IList linesPatch = Json.List(patch, "lines");
            if (linesPatch != null)
            {
                // Carry each existing line's recording onto the edited row with the same id.
                var old = StudioProject.Items(p, "lines").ToDictionary(l => Json.Str(l, "id"), l => l);
                var merged = new List<object>();
                foreach (object o in linesPatch)
                {
                    var lp = Json.Obj(o);
                    if (lp == null) continue;
                    var row = new Dictionary<string, object>(lp);
                    Dictionary<string, object> prior;
                    if (Json.Str(lp, "id") != null && old.TryGetValue(Json.Str(lp, "id"), out prior))
                    {
                        row["audio"] = Json.Get(prior, "audio");
                        row["duration"] = Json.Get(prior, "duration");
                        row["voiced_text"] = Json.Get(prior, "voiced_text");
                    }
                    else { row.Remove("audio"); row.Remove("duration"); row.Remove("voiced_text"); }
                    merged.Add(row);
                }
                var lines = StudioScript.NormalizeLines(p, merged, false);
                bool allVoiced = lines.All(l => Json.Get((Dictionary<string, object>)l, "audio") != null);
                p["lines"] = lines;
                p["shots"] = StudioPlanner.Plan(p);
                StudioPlanner.Time(p);
                StudioProject.Invalidate(p, allVoiced && StudioProject.StateOf(p, "voices") == "done" ? "scene" : "voices");
                if (StudioProject.StateOf(p, "script") != "done") StudioProject.SetStage(p, "script", "done", "Edited by you.");
            }
        }
    }
}
