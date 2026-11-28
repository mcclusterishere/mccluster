using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using McClusterDesktop;

internal static class PrimeChatPrivacyTests
{
    private const string OwnerA = "11111111-1111-4111-8111-111111111111";
    private const string OwnerB = "22222222-2222-4222-8222-222222222222";
    private const string OrgA = "33333333-3333-4333-8333-333333333333";
    private const string OrgB = "44444444-4444-4444-8444-444444444444";
    private const string Model = "fixture-local-model";
    private const string TitleA = "Scoped local history A";
    private const string OtherOrgTitle = "Scoped local history B in another organization";
    private const string OtherOwnerTitle = "Another owner local history";
    private const string LegacyTitle = "Unscoped legacy device history";

    // Ready speech and a capture tripwire make authorization, rather than missing hardware,
    // decide whether Start is allowed. These fixtures never capture or synthesize audio.
    private sealed class Speech : ICallSpeech
    {
        public string UnavailableReason { get { return null; } }
        public Task<string> TranscribeAsync(short[] samples, CancellationToken token) { throw new NotSupportedException(); }
        public Task<CallPcm> SynthesizeAsync(string answer, CancellationToken token) { throw new NotSupportedException(); }
    }
    private sealed class Audio : ICallAudio
    {
        internal int Opens;
        public IDisposable Capture(Action<short[]> frame, Action<Exception> fault)
        { Opens++; throw new InvalidOperationException("The fixture has no real microphone."); }
        public Task PlayAsync(CallPcm pcm, CancellationToken token) { throw new NotSupportedException(); }
    }

    private sealed class Accounts : IOwnerChatTransport
    {
        internal string Owner = OwnerA, Org = OrgA;
        internal string Session = Guid.NewGuid().ToString("D");
        internal Exception Denied;
        internal int Verifications, DiscoveryCalls, HistoryCalls, Writes;
        private TaskCompletionSource<OwnerLocalScope> local;
        private TaskCompletionSource<List<OwnerChatTarget>> remote;
        public string SessionId { get { return Session; } }
        private string Name { get { return Owner == OwnerA ? "owner-a" : "owner-b"; } }
        private OwnerChatTarget Worker { get { return new OwnerChatTarget { Target = "ovh", NodeId = Name + "-worker",
            Name = Name + " fixture worker", Implementation = "fixture.cpu", Model = "fixture", SessionId = Session }; } }

        internal void Change(string owner, string org)
        { Owner = owner; Org = org; Session = Guid.NewGuid().ToString("D"); Denied = null; }
        internal void HoldLocal() { local = new TaskCompletionSource<OwnerLocalScope>(); }
        internal void ReleaseLocal()
        {
            var held = local; local = null;
            if (Denied != null) held.SetException(Denied);
            else held.SetResult(new OwnerLocalScope(Owner, Org, Session));
        }
        public Task<OwnerLocalScope> VerifyOwnerLocalAsync()
        {
            Verifications++;
            if (local != null) return local.Task;
            if (Denied != null) throw Denied;
            return Task.FromResult(new OwnerLocalScope(Owner, Org, Session));
        }
        internal void HoldRemote() { remote = new TaskCompletionSource<List<OwnerChatTarget>>(); }
        internal void ReleaseRemote()
        { var held = remote; remote = null; held.SetResult(new List<OwnerChatTarget> { Worker }); }
        public Task<List<OwnerChatTarget>> DiscoverAsync()
        { DiscoveryCalls++; return remote == null ? Task.FromResult(new List<OwnerChatTarget> { Worker }) : remote.Task; }
        public Task<List<OwnerChatThread>> ListThreadsAsync(string scope)
        { HistoryCalls++; return Task.FromResult(new List<OwnerChatThread> { new OwnerChatThread { ThreadId = Name + "-chat", Title = Name + " fixture title" } }); }
        public Task<List<OwnerChatTurn>> ListTurnsAsync(string scope, string id)
        { HistoryCalls++; return Task.FromResult(new List<OwnerChatTurn> { new OwnerChatTurn { TurnId = "known-turn", Prompt = "fixture question", Target = Worker, Status = "done" } }); }
        public Task<OwnerChatRun> GetAsync(OwnerChatTarget target, string thread, string turn)
        { HistoryCalls++; return Task.FromResult(new OwnerChatRun { Status = "done", Content = Name + " fixture answer", NodeName = Worker.Name, ThreadId = thread, TurnId = turn }); }
        public Task<OwnerChatRun> SubmitAsync(OwnerChatTarget target, string thread, string id, string message) { Writes++; throw new NotSupportedException(); }
        public Task StopAsync(OwnerChatTarget target, string thread, string id) { Writes++; throw new NotSupportedException(); }
    }

    private sealed class View : IDisposable
    {
        internal readonly PrimeChatForm Form;
        internal readonly Accounts Core;
        internal readonly Audio Device = new Audio();
        internal readonly ComboBox Chats, Workers, Targets;
        internal readonly TextBox Prompt;
        internal readonly RichTextBox Transcript;
        internal readonly Button Receipt, Refresh, Workspace, Send, Start, New;
        internal bool ControlUpdatedOffUiThread;
        internal View(JobStore store, Accounts core)
        {
            Core = core;
            Form = new PrimeChatForm(store, delegate { }, delegate { }, core, new Speech(), Device,
                () => Task.FromResult(new OllamaStatus { Reachable = true, Models = new List<OllamaModel> { new OllamaModel { Name = Model } } }));
            Form.Opacity = 0; Form.ShowInTaskbar = false;
            Chats = Get<ComboBox>("threadPicker"); Workers = Get<ComboBox>("modelPicker"); Targets = Get<ComboBox>("targetPicker");
            Prompt = Get<TextBox>("prompt"); Transcript = Get<RichTextBox>("conversation"); Receipt = Get<Button>("receipt");
            Refresh = Get<Button>("refreshModels"); Workspace = Get<Button>("ownerWorkspace"); Send = Get<Button>("send");
            Start = Get<Button>("startCall"); New = Get<Button>("newChat");
            int uiThread = Thread.CurrentThread.ManagedThreadId;
            Start.EnabledChanged += delegate { if (Thread.CurrentThread.ManagedThreadId != uiThread) ControlUpdatedOffUiThread = true; };
        }
        private T Get<T>(string name) where T : Control { return (T)Form.Controls.Find(name, true).Single(); }
        internal bool Has(string title) { return Chats.Items.Cast<object>().Any(x => x.ToString().Contains(title)); }
        internal bool PrivateFieldsHidden()
        {
            return !Has(TitleA) && !Has(OtherOrgTitle) && !Has(OtherOwnerTitle) && !Has(LegacyTitle) &&
                Prompt.Text.Length == 0 && Transcript.Text.Length == 0 && !Receipt.Enabled && !Start.Enabled && !Send.Enabled;
        }
        internal void WaitForTitle(string title)
        {
            Until(() => Refresh.Enabled && Has(title), "authorized title " + title);
            int index = Chats.FindString(title);
            if (Chats.SelectedIndex != index) Chats.SelectedIndex = index;
            Until(() => Refresh.Enabled && Receipt.Enabled, "verified receipt for " + title);
        }
        // A future regression that opens the modal synchronously must fail the test without hanging CI.
        internal void WatchForReceipt(Action onOpen)
        {
            Form.BeginInvoke(new Action(delegate {
                foreach (Form dialog in Form.OwnedForms)
                    if (dialog.Modal) { onOpen(); dialog.Close(); }
            }));
        }
        internal void Recheck()
        {
            int before = Core.Verifications;
            Refresh.PerformClick();
            Until(() => Core.Verifications > before && Refresh.Enabled, "completed local-owner check");
        }
        public void Dispose() { Form.Close(); Form.Dispose(); }
    }

    internal static void Run(Action<bool, string> assert)
    {
        Exception error = null;
        var sta = new Thread(delegate()
        {
            try
            {
                string root = Path.Combine(Path.GetTempPath(), "equitynet-owner-view-" + Guid.NewGuid().ToString("N"));
                // Match the shell's dispatcher. The inner DoEvents calls pump each delayed
                // receipt/owner callback while this outer loop keeps the WinForms context alive.
                var previous = SynchronizationContext.Current;
                try
                {
                    using (var loop = new ApplicationContext())
                    using (var context = new WindowsFormsSynchronizationContext())
                    {
                        SynchronizationContext.SetSynchronizationContext(context);
                        context.Post(delegate {
                            try { ExerciseLocal(new JobStore(Path.Combine(root, "local")), assert); ExerciseRemote(new JobStore(Path.Combine(root, "remote")), assert); }
                            catch (Exception ex) { error = ex; }
                            finally { loop.ExitThread(); }
                        }, null);
                        Application.Run(loop);
                    }
                }
                finally
                {
                    SynchronizationContext.SetSynchronizationContext(previous);
                    if (Directory.Exists(root)) Directory.Delete(root, true);
                }
            }
            catch (Exception ex) { error = ex; }
        });
        sta.IsBackground = true;
        sta.SetApartmentState(ApartmentState.STA);
        sta.Start();
        if (!sta.Join(45000)) throw new Exception("Owner presentation fixture timed out.");
        if (error != null) throw new Exception("Owner presentation fixture: " + error.Message, error);
    }

    private static void Until(Func<bool> condition, string step)
    {
        var timer = Stopwatch.StartNew();
        while (!condition() && timer.ElapsedMilliseconds < 5000) { Application.DoEvents(); Thread.Sleep(5); }
        if (!condition()) throw new Exception("Did not reach " + step + ".");
    }

    // Seed with the production job structure, scope, signing key and save operation, with no inference.
    private static void Seed(JobStore store, string title, string answer)
    {
        LocalJob job = new LocalConversation().Create(store, Model, title);
        DesktopTests.SaveChatFixture(store, job, JobState.Done, answer, "2026-11-27T00:00:00Z");
    }

    // Old previews wrote native Chat rows directly to the device ledger. Build that
    // historical representation on disk: today's admission code must refuse to create it.
    internal static LocalJob SeedLegacy(JobStore device, string title, string answer)
    {
        var job = new LocalJob {
            Id = "job_" + Guid.NewGuid().ToString("N"), CreatedAt = JobStore.Now(), Kind = JobKind.Chat,
            Target = JobTarget.LocalDevice, State = JobState.Done,
            Input = new Dictionary<string, object> { { "local_chat_id", Guid.NewGuid().ToString("N") },
                { "local_chat_title", title }, { "local_chat_route", "prime" }, { "prompt", title }, { "model", Model },
                { "history_jobs", new string[0] }, { "device", DeviceChoice.Ollama }, { "max_attempts", 1 } },
            Result = new Dictionary<string, object> { { "content", answer } }
        };
        job.Receipt = new Dictionary<string, object> { { "schema", "mccluster-desktop-receipt/2" }, { "job_id", job.Id },
            { "kind", job.Kind }, { "state", job.State }, { "evidence_scope", "local_device_only" }, { "hosted_inference_used", false },
            { "finished_at", job.CreatedAt }, { "input_sha256", Canonical.Sha256Hex(Canonical.Json(job.Input)) },
            { "output_sha256", Canonical.Sha256Hex(Canonical.Json(job.Result)) } };
        using (DeviceKey key = DeviceKey.Load(device.Root)) key.Sign(job.Receipt);
        File.WriteAllText(Path.Combine(device.JobsDir, job.Id + ".json"), Json.Pretty(job.ToDictionary()));
        return job;
    }

    private static void ExerciseLocal(JobStore device, Action<bool, string> assert)
    {
        var accountStore = device.OpenOwnerChat(OwnerA, OrgA);
        Seed(accountStore, TitleA, "Answer for scope A.");
        Seed(device.OpenOwnerChat(OwnerA, OrgB), OtherOrgTitle, "Answer for the second organization.");
        Seed(device.OpenOwnerChat(OwnerB, OrgB), OtherOwnerTitle, "Answer for the second owner.");
        SeedLegacy(device, LegacyTitle, "Legacy device answer.");
        var core = new Accounts { Denied = new OwnerChatAuthorityException("Signed out.") };
        using (var view = new View(device, core))
        {
            view.Form.Show();
            Until(() => core.Verifications > 0 && view.Refresh.Enabled, "signed-out landing");
            assert(view.PrivateFieldsHidden(), "signed-out local chat conceals all signed histories, drafts and receipts and disables Send and microphone");
            core.Denied = null;
            view.Recheck(); view.WaitForTitle(TitleA);
            assert(view.Transcript.Text.Contains("Answer for scope A.") && !view.Has(OtherOrgTitle) && !view.Has(OtherOwnerTitle) && !view.Has(LegacyTitle),
                "a live verified owner sees its scoped local receipt and answer only");

            view.Prompt.Text = "private unsent fixture draft";
            assert(view.Send.Enabled, "the verified chat enables a nonempty local draft");
            core.HoldLocal();
            view.Refresh.PerformClick();
            assert(view.PrivateFieldsHidden(), "refresh synchronously conceals local data while owner verification is outstanding");
            core.ReleaseLocal();
            view.WaitForTitle(TitleA);
            assert(view.Prompt.Text == "private unsent fixture draft" && view.Transcript.Text.Contains("Answer for scope A."),
                "uninterrupted same-owner same-organization verification restores the draft, answer and receipt");

            // Block job creation even if a regression dispatches a stale Send. The fixture cannot reach a model.
            string jobs = accountStore.JobsDir, parked = jobs + ".fixture-parked";
            Directory.Move(jobs, parked);
            try
            {
                File.WriteAllText(jobs, "fixture write barrier");
                int before = core.Verifications;
                core.HoldLocal();
                view.Send.PerformClick();
                Until(() => core.Verifications > before, "fresh authorization before sending a stale draft");
                core.Denied = new OwnerChatAuthorityException("Session expired.");
                core.ReleaseLocal();
                Until(() => view.Refresh.Enabled, "settled expired send");
                assert(view.PrivateFieldsHidden() && !Directory.EnumerateFiles(parked, "job_*.json").Skip(1).Any(),
                    "expired send cannot enqueue a local job or reveal the previous owner's receipt or draft");
            }
            finally { if (File.Exists(jobs)) File.Delete(jobs); Directory.Move(parked, jobs); }

            core.Denied = null; view.Recheck(); view.WaitForTitle(TitleA); view.Prompt.Clear();
            Until(() => view.Start.Enabled, "verified local chat with fixture speech ready");
            int checks = core.Verifications;
            core.HoldLocal();
            view.Start.PerformClick();
            Until(() => core.Verifications > checks, "fresh authorization before starting capture");
            assert(view.Device.Opens == 0, "capture awaits a fresh owner result before opening any microphone");
            core.Denied = new OwnerChatAuthorityException("This member is not the house owner.");
            core.ReleaseLocal();
            Until(() => view.Refresh.Enabled, "settled non-owner microphone attempt");
            assert(view.PrivateFieldsHidden() && view.Device.Opens == 0, "another member cannot start capture, send or see local chat history");

            core.Denied = null; view.Recheck(); view.WaitForTitle(TitleA);
            view.Prompt.Text = "draft before disconnect";
            bool revealed = false;
            int receiptChecks = core.Verifications;
            core.HoldLocal();
            view.WatchForReceipt(delegate { revealed = true; });
            view.Receipt.PerformClick();
            Until(() => core.Verifications > receiptChecks, "fresh authorization before opening a local receipt");
            assert(view.PrivateFieldsHidden(), "a pending receipt check conceals the prior owner's data");
            core.Denied = new IOException("Owner verification is offline.");
            core.ReleaseLocal();
            Until(() => view.Refresh.Enabled, "disconnected receipt check");
            Application.DoEvents();
            assert(!revealed, "disconnected receipt attempt did not open a modal");
            assert(!view.Has(TitleA) && !view.Has(OtherOrgTitle) && !view.Has(OtherOwnerTitle) && !view.Has(LegacyTitle),
                "disconnected receipt attempt conceals every private thread title, current=" + view.Has(TitleA) + ", otherOrg=" + view.Has(OtherOrgTitle) + ", otherOwner=" + view.Has(OtherOwnerTitle) + ", legacy=" + view.Has(LegacyTitle));
            assert(view.Prompt.Text.Length == 0, "disconnected receipt attempt conceals the draft");
            assert(view.Transcript.Text.Length == 0, "disconnected receipt attempt conceals the transcript");
            assert(!view.Receipt.Enabled, "disconnected receipt attempt keeps receipt disabled");
            assert(!view.Start.Enabled && !view.Send.Enabled, "disconnected receipt attempt keeps microphone and Send disabled");

            core.Change(OwnerA, OrgA); view.Recheck(); view.WaitForTitle(TitleA);
            view.Prompt.Text = "private draft for first organization";
            core.Change(OwnerA, OrgB); view.Recheck(); view.WaitForTitle(OtherOrgTitle);
            assert(!view.Has(TitleA) && view.Prompt.Text == "" && view.Transcript.Text.Contains("Answer for the second organization.") &&
                !view.Transcript.Text.Contains("Answer for scope A."), "the same owner in a different organization cannot recover prior local titles, answers or draft");
            view.Prompt.Text = "private draft for first owner";
            core.Change(OwnerB, OrgB); view.Recheck(); view.WaitForTitle(OtherOwnerTitle);
            assert(!view.Has(OtherOrgTitle) && !view.Has(TitleA) && !view.Has(LegacyTitle) && view.Prompt.Text == "" &&
                view.Transcript.Text.Contains("Answer for the second owner."), "an owner switch within one organization selects only the new owner's local history");
            bool observed = false, cleared = false, fallback = false;
            Form opened = null;
            using (var watcher = new System.Windows.Forms.Timer { Interval = 30 })
            {
                watcher.Tick += delegate {
                    if (opened != null) return;
                    opened = Application.OpenForms.Cast<Form>().FirstOrDefault(f => f != view.Form && f.Modal && f.Text == "Local job receipt");
                    if (opened == null) return;
                    var details = opened.Controls.OfType<TextBox>().Single();
                    observed = details.Text.Contains("mccluster-desktop-receipt");
                    view.Form.ConcealOwnerWorkspace();
                    cleared = details.Text.Length == 0;
                    if (opened.Visible && opened.DialogResult == DialogResult.None) { fallback = true; opened.Close(); }
                };
                watcher.Start();
                view.Receipt.PerformClick();
                Until(() => opened != null, "fixture receipt modal");
            }
            assert(observed && cleared && !fallback && !opened.Visible,
                "workspace change clears an already open receipt and closes the modal, observed=" + observed +
                ", cleared=" + cleared + ", forced=" + fallback + ", visible=" + opened.Visible);
            assert(!view.ControlUpdatedOffUiThread, "local authorization control updates stay on the WinForms dispatch thread");
            assert(core.DiscoveryCalls == 0 && core.HistoryCalls == 0 && core.Writes == 0 && view.Device.Opens == 0,
                "local chat verification never discovers Core nodes, reads Core history, dispatches work or captures real audio");
        }
    }

    private static void ExerciseRemote(JobStore device, Action<bool, string> assert)
    {
        var core = new Accounts();
        using (var view = new View(device, core))
        {
            view.Form.Show();
            Until(() => core.Verifications > 0 && view.New.Enabled && view.Refresh.Enabled, "verified empty local chat");
            view.New.PerformClick();
            Until(() => view.Targets.Enabled && view.Refresh.Enabled, "editable target on new chat");
            view.Targets.SelectedIndex = view.Targets.FindStringExact("OVH CPU");
            view.WaitForTitle("owner-a fixture title");
            assert(view.Transcript.Text.Contains("owner-a fixture answer"), "explicit Core selection displays the selected owner's verified saved turn");
            view.Prompt.Text = "first owner's remote draft";
            view.Workspace.PerformClick();
            assert(!view.Form.Visible && view.Prompt.Text == "" && view.Transcript.Text == "" && !view.Receipt.Enabled &&
                !view.Has("owner-a") && view.Workers.Items.Count == 0, "leaving Core chat synchronously conceals owner-only fields");

            core.HoldRemote();
            view.Form.Show();
            assert(!view.Has("owner-a") && view.Prompt.Text == "" && !view.Receipt.Enabled, "returning to remote chat conceals its prior view during discovery");
            core.ReleaseRemote(); view.WaitForTitle("owner-a fixture title");
            assert(view.Prompt.Text == "first owner's remote draft" && view.Transcript.Text.Contains("owner-a fixture answer"),
                "same verified remote session restores its draft, receipt and answer");

            view.New.PerformClick();
            Until(() => view.Refresh.Enabled && view.Targets.Enabled, "new local chat after viewing saved Core history");
            view.Prompt.Text = "a local fixture draft";
            core.HoldLocal();
            view.Refresh.PerformClick();
            assert(!view.Has("owner-a") && view.Prompt.Text == "" && view.Transcript.Text == "",
                "even when local chat is selected, a pending owner check conceals the previous remote row and the current draft");
            core.ReleaseLocal();
            Until(() => view.Refresh.Enabled && view.Prompt.Text == "a local fixture draft", "same owner local draft after refresh");
            view.New.PerformClick();
            Until(() => view.Targets.Enabled && view.Refresh.Enabled, "editable target when returning to Core");
            view.Targets.SelectedIndex = view.Targets.FindStringExact("OVH CPU");
            view.WaitForTitle("owner-a fixture title");
            assert(view.Prompt.Text == "first owner's remote draft", "the confirmed same remote workspace retains its own unsent draft");

            core.HoldRemote();
            view.Refresh.PerformClick();
            assert(!view.Has("owner-a") && view.Prompt.Text == "" && view.Transcript.Text == "" && view.Workers.Items.Count == 0 && !view.Receipt.Enabled,
                "unresolved remote discovery conceals the prior account's title, worker, draft and receipt");
            core.Change(OwnerB, OrgA);
            core.ReleaseRemote(); view.WaitForTitle("owner-b fixture title");
            assert(!view.Has("owner-a") && view.Prompt.Text == "" && !view.Transcript.Text.Contains("owner-a") && view.Transcript.Text.Contains("owner-b fixture answer"),
                "the new remote owner sees its own receipt and cannot recover the previous remote account's data");
            assert(!view.ControlUpdatedOffUiThread && core.Writes == 0, "remote fixtures update on the UI thread and only read synthetic history");
        }
    }
}
