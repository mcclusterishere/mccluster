using System;
using System.Collections;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace McClusterDesktop
{
    internal sealed class OwnerChatAuthorityException : InvalidOperationException
    {
        internal OwnerChatAuthorityException(string message) : base(message) { }
    }

    internal interface IOwnerChatTransport
    {
        string SessionId { get; }
        Task<OwnerLocalScope> VerifyOwnerLocalAsync();
        Task<List<OwnerChatTarget>> DiscoverAsync();
        Task<List<OwnerChatThread>> ListThreadsAsync(string sessionId);
        Task<List<OwnerChatTurn>> ListTurnsAsync(string sessionId, string threadId);
        Task StopAsync(OwnerChatTarget target, string threadId, string turnId);
        Task<OwnerChatRun> SubmitAsync(OwnerChatTarget target, string threadId, string messageId, string content);
        Task<OwnerChatRun> GetAsync(OwnerChatTarget target, string threadId, string turnId);
    }

    // An observation of the signed-in account for one operation. Native never saves it as an offline grant.
    internal sealed class OwnerLocalScope
    {
        internal readonly string OwnerId, OrganizationId, SessionId;

        internal OwnerLocalScope(string ownerId, string organizationId, string sessionId)
        {
            OwnerId = ownerId;
            OrganizationId = organizationId;
            SessionId = sessionId;
        }
    }

    internal sealed class OwnerChatTarget
    {
        internal string Target, NodeId, Name, Implementation, Model, SessionId;
    }

    internal sealed class OwnerChatRun
    {
        internal string Status, ThreadId, TurnId, Content, Error, NodeId, NodeName, HardwareMode, Model, Implementation, ComputeTaskId;
    }

    internal sealed class OwnerChatThread
    {
        internal string ThreadId, Title;
    }

    internal sealed class OwnerChatTurn
    {
        internal string TurnId, Prompt, Status;
        internal OwnerChatTarget Target;
    }

    internal enum OwnerChatOperation { Discover, Submit, Get, History, Stop, VerifyOwnerLocal }

    internal interface IOwnerChatPage
    {
        Task<Dictionary<string, object>> RequestAsync(OwnerChatOperation operation, Dictionary<string, object> arguments);
    }

    internal sealed partial class OwnerChatTransport : IOwnerChatTransport
    {
        private readonly IOwnerChatPage page;
        public string SessionId { get; private set; }
        private string writableSession;
        private int discoveryGeneration;
        private int localVerification;
        private static readonly Regex NodeId = new Regex(@"\Anode_[0-9a-f]{24,64}\z");
        private static readonly Regex Implementation = new Regex(@"\A[a-z0-9][a-z0-9._:-]{0,99}\z");

        internal OwnerChatTransport(IOwnerChatPage page) { this.page = page; }

        private static InvalidOperationException Unverified()
        {
            return new InvalidOperationException("Core returned an incomplete or mismatched receipt. The answer was withheld.");
        }

        private static string Field(object body, string key, int limit)
        {
            string value = Json.Get(body, key) as string;
            if (string.IsNullOrWhiteSpace(value) || value.Length > limit) throw Unverified();
            return value;
        }

        private static bool IsGuid(string value)
        {
            Guid parsed;
            return value != null && value.Length == 36 && Guid.TryParseExact(value, "D", out parsed) && parsed != Guid.Empty;
        }

        private static void CheckTarget(OwnerChatTarget target)
        {
            if (target == null || !(target.Target == "ovh" || target.Target == "connected" || target.Target == "prime")
                || !IsGuid(target.SessionId) || !NodeId.IsMatch(target.NodeId ?? "") || !Implementation.IsMatch(target.Implementation ?? "")
                || string.IsNullOrWhiteSpace(target.Model) || target.Model.Length > 200)
                throw new InvalidOperationException("Select a verified worker and model in the signed-in owner workspace.");
        }

        private async Task<Dictionary<string, object>> RequestAsync(OwnerChatOperation operation, Dictionary<string, object> arguments)
        {
            int generation = discoveryGeneration;
            try { return await page.RequestAsync(operation, arguments); }
            catch (OwnerChatAuthorityException)
            {
                if (generation == discoveryGeneration)
                {
                    ++discoveryGeneration;
                    ++localVerification;
                    SessionId = null;
                    writableSession = null;
                }
                throw;
            }
        }

        public async Task<OwnerLocalScope> VerifyOwnerLocalAsync()
        {
            int check = ++localVerification;
            Dictionary<string, object> result;
            try
            {
                result = await RequestAsync(OwnerChatOperation.VerifyOwnerLocal, new Dictionary<string, object>());
            }
            catch (OwnerChatAuthorityException) { throw; }
            catch (Exception)
            {
                throw new OwnerChatAuthorityException("Local chat is locked. Reconnect to the McCluster account service and verify the house owner.");
            }

            if (check != localVerification)
                throw new OwnerChatAuthorityException("The owner check changed. Verify the active account again.");
            string owner = Json.Get(result, "owner_id") as string;
            string org = Json.Get(result, "org_id") as string;
            string session = Json.Get(result, "session_id") as string;
            if (result == null || result.Count != 3 || !IsGuid(owner) || !IsGuid(org) || !IsGuid(session))
                throw new OwnerChatAuthorityException("Local chat is locked. The owner workspace returned an incomplete account check.");

            if (SessionId != null && !string.Equals(SessionId, session, StringComparison.OrdinalIgnoreCase))
            {
                ++discoveryGeneration;
                SessionId = null;
                writableSession = null;
            }
            return new OwnerLocalScope(Guid.Parse(owner).ToString("D"), Guid.Parse(org).ToString("D"), Guid.Parse(session).ToString("D"));
        }

        public async Task<List<OwnerChatTarget>> DiscoverAsync()
        {
            int generation = ++discoveryGeneration;
            writableSession = null;
            var result = await RequestAsync(OwnerChatOperation.Discover, new Dictionary<string, object>());
            if (generation != discoveryGeneration) throw new OwnerChatAuthorityException("A newer workspace check is available. Refresh the chat targets.");
            SessionId = null;
            string session = Field(result, "session_id", 36);
            IList nodes = Json.List(result, "targets");
            if (!IsGuid(session) || nodes == null || nodes.Count > 64) throw Unverified();
            bool canStop = object.Equals(Json.Get(result, "can_stop"), true);
            if (!canStop && nodes.Count > 0) throw new InvalidOperationException("Core must support stopping a turn before native chat can send one.");
            var targets = new List<OwnerChatTarget>();
            foreach (object node in nodes)
            {
                targets.Add(ReadTarget(node, session));
            }
            SessionId = session;
            writableSession = canStop ? session : null;
            return targets;
        }

        private static OwnerChatTarget ReadTarget(object row, string session)
        {
            var target = new OwnerChatTarget { Target = Field(row, "target", 12), NodeId = Field(row, "node_id", 72),
                Implementation = Field(row, "implementation", 100), Model = Field(row, "model", 200),
                Name = Field(row, "name", 160), SessionId = session };
            CheckTarget(target);
            return target;
        }

        private void RequireSession(string session)
        {
            if (!IsGuid(session) || SessionId != session) throw new OwnerChatAuthorityException("The signed-in workspace changed. Refresh the chat targets.");
        }

        public async Task<List<OwnerChatThread>> ListThreadsAsync(string sessionId)
        {
            RequireSession(sessionId);
            var result = await RequestAsync(OwnerChatOperation.History, new Dictionary<string, object> { { "session_id", sessionId } });
            var threads = Json.List(result, "threads");
            if (threads == null || threads.Count > 40) throw Unverified();
            var items = new List<OwnerChatThread>();
            foreach (object row in threads)
            {
                string id = Field(row, "thread_id", 36);
                if (!IsGuid(id)) throw Unverified();
                items.Add(new OwnerChatThread { ThreadId = id, Title = Field(row, "title", 200) });
            }
            RequireSession(sessionId);
            return items;
        }

        public async Task<List<OwnerChatTurn>> ListTurnsAsync(string sessionId, string threadId)
        {
            RequireSession(sessionId);
            if (!IsGuid(threadId)) throw Unverified();
            var result = await RequestAsync(OwnerChatOperation.History, new Dictionary<string, object> { { "session_id", sessionId }, { "thread_id", threadId } });
            var turns = Json.List(result, "turns");
            if (Field(result, "thread_id", 36) != threadId || turns == null || turns.Count > 40) throw Unverified();
            var items = new List<OwnerChatTurn>();
            foreach (object row in turns)
            {
                string id = Field(row, "turn_id", 36), state = Field(row, "status", 16);
                if (!IsGuid(id) || !(state == "done" || state == "pending" || state == "failed" || state == "canceled")) throw Unverified();
                items.Add(new OwnerChatTurn { TurnId = id, Prompt = Field(row, "prompt", 12000), Status = state, Target = ReadTarget(row, sessionId) });
            }
            RequireSession(sessionId);
            return items;
        }

        public async Task StopAsync(OwnerChatTarget target, string threadId, string turnId)
        {
            var args = Arguments(target, threadId, turnId);
            args.Add("turn_id", turnId);
            var result = await RequestAsync(OwnerChatOperation.Stop, args);
            RequireSession(target.SessionId);
            if (ReadState(result, threadId, turnId).Status != "canceled") throw new InvalidOperationException("Core did not confirm that the turn was stopped. Reconnect to check the receipt.");
        }

        private Dictionary<string, object> Arguments(OwnerChatTarget target, string threadId, string turnId)
        {
            CheckTarget(target);
            RequireSession(target.SessionId);
            if (!IsGuid(threadId) || !IsGuid(turnId)) throw new InvalidOperationException("This conversation or turn has an invalid identifier.");
            return new Dictionary<string, object> { { "session_id", target.SessionId }, { "target", target.Target },
                { "node_id", target.NodeId }, { "implementation", target.Implementation }, { "thread_id", threadId } };
        }

        public async Task<OwnerChatRun> SubmitAsync(OwnerChatTarget target, string threadId, string messageId, string content)
        {
            var args = Arguments(target, threadId, messageId);
            if (writableSession != target.SessionId) throw new InvalidOperationException("Refresh the worker list to confirm Core can stop this turn.");
            if (string.IsNullOrWhiteSpace(content) || content.Length > 12000)
                throw new InvalidOperationException("Enter a message of up to 12,000 characters.");
            args.Add("message_id", messageId);
            args.Add("content", content);
            var result = await RequestAsync(OwnerChatOperation.Submit, args);
            RequireSession(target.SessionId);
            var run = ReadState(result, threadId, messageId);
            if (run.Status != "pending") throw Unverified();
            return run;
        }

        private static OwnerChatRun ReadState(object result, string threadId, string turnId)
        {
            if (!string.Equals(Field(result, "thread_id", 36), threadId, StringComparison.OrdinalIgnoreCase)
                || !string.Equals(Field(result, "turn_id", 36), turnId, StringComparison.OrdinalIgnoreCase)) throw Unverified();
            return new OwnerChatRun { ThreadId = threadId, TurnId = turnId, Status = Field(result, "status", 16) };
        }

        public async Task<OwnerChatRun> GetAsync(OwnerChatTarget target, string threadId, string turnId)
        {
            var args = Arguments(target, threadId, turnId);
            args.Add("turn_id", turnId);
            var result = await RequestAsync(OwnerChatOperation.Get, args);
            RequireSession(target.SessionId);
            var run = ReadState(result, threadId, turnId);
            if (run.Status == "pending") return run;
            if (run.Status == "failed")
            {
                run.Error = "The selected Core turn failed or was refused. No verified answer is available.";
                return run;
            }
            if (run.Status != "done" || Field(result, "target", 12) != target.Target || Field(result, "node_id", 72) != target.NodeId
                || Field(result, "implementation", 100) != target.Implementation || Field(result, "model", 200) != target.Model) throw Unverified();
            run.NodeId = target.NodeId;
            run.NodeName = Field(result, "node_name", 160);
            run.Implementation = target.Implementation;
            run.Model = target.Model;
            run.HardwareMode = Json.Get(result, "hardware_mode") as string;
            if ((target.Target == "ovh" && run.HardwareMode != "cpu-only") || (target.Target == "prime" && run.HardwareMode != "gpu-verified")) throw Unverified();
            if (target.Target == "connected" && run.HardwareMode != "cpu-only" && run.HardwareMode != "gpu-verified") run.HardwareMode = null;
            run.ComputeTaskId = Field(result, "compute_task_id", 36);
            if (!IsGuid(run.ComputeTaskId)) throw Unverified();
            run.Content = Field(result, "content", 30000);
            return run;
        }
    }
}
