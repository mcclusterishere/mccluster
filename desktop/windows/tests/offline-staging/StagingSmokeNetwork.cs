#if MCCLUSTER_OFFLINE_STAGING
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace McClusterDesktop
{
    internal enum StagingEndpointMode { Owner, Member, ServerError, Disconnected }

    // Disposable loopback authorities. Only an actual refused TCP connection is classified as loss.
    internal sealed class StagingSmokeEndpoint : IDisposable
    {
        private readonly object access = new object();
        private TcpListener server;
        private readonly bool workspace;
        private StagingEndpointMode mode;
        internal readonly int Port;
        internal int Requests, RefusedConnections;
        internal string Session = StagingSmokeNetwork.Session;
        internal string Principal = StagingSmokeNetwork.Owner;
        internal string Organization = StagingSmokeNetwork.Organization;

        internal StagingSmokeEndpoint(bool isWorkspace)
        {
            workspace = isWorkspace;
            server = new TcpListener(IPAddress.Loopback, 0);
            server.Start();
            Port = ((IPEndPoint)server.LocalEndpoint).Port;
            Accept(server);
        }

        internal void Set(StagingEndpointMode next)
        {
            lock (access)
            {
                mode = next;
                if (next == StagingEndpointMode.Disconnected)
                {
                    if (server != null) server.Stop();
                    server = null;
                }
                else if (server == null)
                {
                    server = new TcpListener(IPAddress.Loopback, Port);
                    server.Start();
                    Accept(server);
                }
            }
        }

        private async void Accept(TcpListener listener)
        {
            while (true)
            {
                TcpClient client;
                try { client = await listener.AcceptTcpClientAsync().ConfigureAwait(false); }
                catch (ObjectDisposedException) { return; }
                catch (SocketException) { return; }
                await Reply(client).ConfigureAwait(false);
            }
        }

        private async Task Reply(TcpClient client)
        {
            using (client)
            {
                try
                {
                    var stream = client.GetStream();
                    var reader = new StreamReader(stream, Encoding.ASCII, false, 512, true);
                    string first = await reader.ReadLineAsync().ConfigureAwait(false);
                    bool expected = first != null && first.StartsWith(
                        workspace ? "GET /workspace " : "GET /status ", StringComparison.Ordinal);
                    // Drain the small request headers before replying and closing.
                    for (int i = 0; i < 32; i++)
                    {
                        string header = await reader.ReadLineAsync().ConfigureAwait(false);
                        if (String.IsNullOrEmpty(header)) break;
                    }
                    Interlocked.Increment(ref Requests);
                    StagingEndpointMode state;
                    lock (access) state = mode;
                    int status = !expected ? 404 : state == StagingEndpointMode.Owner ? 200 :
                        state == StagingEndpointMode.Member ? 403 : 503;
                    var body = new Dictionary<string, object>();
                    if (status == 200)
                    {
                        body["principal"] = Principal;
                        body["organization"] = Organization;
                        body["session"] = Session;
                        body["house_owner"] = true;
                        body["enabled"] = true;
                        body["recent_authentication"] = true;
                    }
                    byte[] content = Encoding.UTF8.GetBytes(Json.Compact(body));
                    byte[] headers = Encoding.ASCII.GetBytes("HTTP/1.1 " + status + " Fixture\r\n" +
                        "Content-Type: application/json\r\nContent-Length: " + content.Length +
                        "\r\nConnection: close\r\n\r\n");
                    await stream.WriteAsync(headers, 0, headers.Length).ConfigureAwait(false);
                    await stream.WriteAsync(content, 0, content.Length).ConfigureAwait(false);
                }
                catch (IOException) { }
                catch (SocketException) { }
                catch (ObjectDisposedException) { }
            }
        }

        internal StagingProbeResult Observe(out Dictionary<string, object> body)
        {
            body = null;
            var url = "http://127.0.0.1:" + Port + (workspace ? "/workspace" : "/status");
            var request = (HttpWebRequest)WebRequest.Create(url);
            request.Proxy = null;
            request.KeepAlive = false;
            request.AllowAutoRedirect = false;
            request.Timeout = request.ReadWriteTimeout = 1500;
            try
            {
                using (var response = (HttpWebResponse)request.GetResponse())
                using (var reader = new StreamReader(response.GetResponseStream()))
                {
                    body = Json.Obj(Json.Parse(reader.ReadToEnd()));
                    return response.StatusCode == HttpStatusCode.OK && body != null
                        ? StagingProbeResult.Verified : StagingProbeResult.Unknown;
                }
            }
            catch (WebException failure)
            {
                using (var response = failure.Response as HttpWebResponse)
                {
                    if (response != null && (response.StatusCode == HttpStatusCode.Forbidden ||
                        response.StatusCode == HttpStatusCode.Unauthorized)) return StagingProbeResult.Denied;
                }
                if (failure.Status == WebExceptionStatus.ConnectFailure)
                {
                    var socket = failure.GetBaseException() as SocketException;
                    if (socket != null && socket.SocketErrorCode == SocketError.ConnectionRefused)
                    {
                        Interlocked.Increment(ref RefusedConnections);
                        return StagingProbeResult.TransportLost;
                    }
                }
                return StagingProbeResult.Unknown;
            }
        }

        public void Dispose() { Set(StagingEndpointMode.Disconnected); }
    }

    // A managed HTTP client cannot make a non-fixture request through the default proxy.
    // The actual desktop job runner bypasses proxies, but its explicit Ollama route accepts only loopback.
    internal sealed class StagingDenyProxy : IWebProxy, IDisposable
    {
        private readonly TcpListener deadEnd;
        private readonly Uri reject;
        private readonly HashSet<int> allowed;
        internal int UnexpectedTargets, ProxyConnections;
        internal StagingDenyProxy(params int[] allowedPorts)
        {
            allowed = new HashSet<int>(allowedPorts);
            deadEnd = new TcpListener(IPAddress.Loopback, 0);
            deadEnd.Start();
            reject = new Uri("http://127.0.0.1:" + ((IPEndPoint)deadEnd.LocalEndpoint).Port);
            Accept();
        }
        internal Uri Address { get { return reject; } }
        public ICredentials Credentials { get; set; }
        public bool IsBypassed(Uri target)
        {
            return target.Scheme == "http" && target.Host == "127.0.0.1" && allowed.Contains(target.Port);
        }
        public Uri GetProxy(Uri target)
        {
            if (IsBypassed(target)) return target;
            Interlocked.Increment(ref UnexpectedTargets);
            return reject;
        }
        private async void Accept()
        {
            while (true)
            {
                try
                {
                    using (var client = await deadEnd.AcceptTcpClientAsync().ConfigureAwait(false))
                        Interlocked.Increment(ref ProxyConnections);
                }
                catch (SocketException) { return; }
                catch (ObjectDisposedException) { return; }
            }
        }
        public void Dispose() { deadEnd.Stop(); }
    }

    internal sealed class StagingSmokeNetwork : IDisposable
    {
        internal const string Owner = "61111111-1111-4111-8111-111111111111";
        internal const string Organization = "62222222-2222-4222-8222-222222222222";
        internal const string Session = "63333333-3333-4333-8333-333333333333";

        internal readonly StagingSmokeEndpoint Account = new StagingSmokeEndpoint(false);
        internal readonly StagingSmokeEndpoint Workspace = new StagingSmokeEndpoint(true);
        internal readonly StagingDenyProxy Egress;
        internal StagingSmokeNetwork(string fixtureRoot, bool useModel)
        {
            Egress = new StagingDenyProxy(Account.Port, Workspace.Port, useModel ? 11434 : 0);
            WebRequest.DefaultWebProxy = Egress;
            // No app-wide or machine-wide network configuration. Any unexpected WebView traffic
            // is confined by both this process's Chromium proxy and fail-closed DNS rules.
            Environment.SetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "--proxy-server=" + Egress.Address.GetLeftPart(UriPartial.Authority) +
                " --host-resolver-rules=\"MAP * ~NOTFOUND\" --disable-background-networking --disable-sync --disable-quic");
            Environment.SetEnvironmentVariable("OLLAMA_HOST", useModel ? "http://127.0.0.1:11434" :
                Egress.Address.GetLeftPart(UriPartial.Authority));
            Environment.SetEnvironmentVariable("MCCLUSTER_NODE_STATE_DIR", Path.Combine(fixtureRoot, "absent-node-state"));
            Environment.SetEnvironmentVariable("MCCLUSTER_NODE_MANIFEST", Path.Combine(fixtureRoot, "absent-capabilities.json"));
            Environment.SetEnvironmentVariable("MCCLUSTER_OLLAMA_ADAPTER_PORT", Egress.Address.Port.ToString());
            Environment.SetEnvironmentVariable("MCCLUSTER_VOICE_PACK", Path.Combine(fixtureRoot, "absent-speech"));
        }

        internal void Set(StagingEndpointMode status, StagingEndpointMode workspace)
        {
            Account.Set(status);
            Workspace.Set(workspace);
        }

        internal StagingAccountProbe Read()
        {
            Dictionary<string, object> status, workspace;
            var a = Account.Observe(out status);
            var b = Workspace.Observe(out workspace);
            return new StagingAccountProbe
            {
                Status = a, Workspace = b,
                OwnerId = status == null ? Owner : Json.Str(status, "principal"),
                OrganizationId = workspace == null ? Organization : Json.Str(workspace, "organization"),
                SessionId = status == null ? Session : Json.Str(status, "session"),
                WorkspaceOwnerId = workspace == null ? Owner : Json.Str(workspace, "principal"),
                HouseOwner = workspace != null && Object.Equals(Json.Get(workspace, "house_owner"), true),
                EnabledOrganization = workspace != null && Object.Equals(Json.Get(workspace, "enabled"), true),
                RecentAuthentication = status != null && Object.Equals(Json.Get(status, "recent_authentication"), true),
                WorkerEligible = true, AssignmentActive = true,
                ExpiresUtc = DateTime.UtcNow.AddMinutes(20), BindingExpiresUtc = DateTime.UtcNow.AddMinutes(20)
            };
        }

        internal Task<OwnerLocalScope> OnlineOnly()
        {
            var r = Read();
            if (r.Status != StagingProbeResult.Verified || r.Workspace != StagingProbeResult.Verified ||
                !r.HouseOwner || !r.EnabledOrganization || !r.RecentAuthentication ||
                r.OwnerId != Owner || r.WorkspaceOwnerId != Owner || r.OrganizationId != Organization ||
                r.SessionId != Session || r.ExpiresUtc <= DateTime.UtcNow)
                throw new OwnerChatAuthorityException("The staging account could not verify the current house owner.");
            return Task.FromResult(new OwnerLocalScope(r.OwnerId, r.OrganizationId, r.SessionId));
        }

        public void Dispose() { Account.Dispose(); Workspace.Dispose(); Egress.Dispose(); }
    }
}
#endif
