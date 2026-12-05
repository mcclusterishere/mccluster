using System;
using System.Collections.Generic;
using System.IO;

namespace McClusterDesktop
{
    // Staging is an explicit, per-launch choice: `McCluster.exe --staging-origin <origin>`.
    //
    //  * Not in a release. The whole mode is compiled only when EQUITYNET_STAGING is defined, and
    //    build-inbox.ps1 -Release (and the SDK Release configuration) leave it undefined. A release
    //    binary answers --staging-origin with a refusal and has no other way to leave production.
    //  * One exact origin. Scheme, host and port must all match for every navigation, new window
    //    and permission request; nothing is a prefix or suffix match. There is no path, query or
    //    credential in the origin and no list of fallbacks.
    //  * Never production. A production host is refused as a staging origin, and in staging the
    //    production hosts and the provider sign-in hosts are blocked like any other site. If the
    //    staging origin does not answer, the window says so and stays where it is.
    //  * Separate state. Staging uses its own folder (EquityNetStaging): its own WebView2 profile,
    //    so no production cookie or sign-in is present, and its own jobs, drafts, keys and log.
    //    The stable install's McClusterDesktop folder is not opened.
    internal sealed class StagingMode
    {
        internal const string Switch = "--staging-origin";
        internal const string DataFolderName = "EquityNetStaging";
        // Everything under these domains is production to this app, listed anywhere or not.
        private static readonly string[] ProductionDomains = { "mccluster.org", "humanuprise.com", "supabase.co" };
        private static readonly HashSet<string> TestLabels = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            { "staging", "stage", "dev", "test", "qa", "sandbox", "preview" };

        internal readonly string Scheme;
        internal readonly string Host;
        internal readonly int Port;
        // "http://127.0.0.1:59875" (no trailing slash). Only letters, digits and . : [ ] - / appear in
        // it, which Parse enforces, so it is safe to place in the fixed script OwnerChatWebView runs.
        internal readonly string Origin;
        internal readonly bool Loopback;

        private StagingMode(string scheme, string host, int port, bool loopback)
        {
            Scheme = scheme;
            Host = host;
            Port = port;
            Loopback = loopback;
            bool defaultPort = (scheme == "https" && port == 443) || (scheme == "http" && port == 80);
            Origin = scheme + "://" + host + (defaultPort ? "" : ":" + port);
        }

        internal string Home { get { return Origin + "/"; } }
        internal string OwnerChat { get { return Origin + "/control.html#home:ask"; } }
        internal string OwnerLocal { get { return Origin + "/auth/owner-local.html"; } }
        internal string OwnerProjects { get { return Origin + "/control.html#create:projects"; } }
        internal string Label { get { return Host + (Origin.EndsWith(":" + Port, StringComparison.Ordinal) ? ":" + Port : ""); } }

        internal static bool Compiled
        {
            get
            {
#if EQUITYNET_STAGING
                return true;
#else
                return false;
#endif
            }
        }

        internal static string DataRoot()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), DataFolderName);
        }

        internal static bool IsProductionHost(string host)
        {
            if (string.IsNullOrEmpty(host)) return false;
            string name = host.TrimEnd('.').ToLowerInvariant();
            foreach (string domain in ProductionDomains)
                if (name == domain || name.EndsWith("." + domain, StringComparison.Ordinal)) return true;
            return false;
        }

        // Returns null and says why when the text is not an acceptable staging origin.
        internal static StagingMode Parse(string text, out string problem)
        {
#if EQUITYNET_STAGING
            problem = null;
            Uri value = Clean(text);
            if (value == null) { problem = "The staging origin must be a plain http or https origin."; return null; }
            if (!string.IsNullOrEmpty(value.UserInfo) || value.AbsolutePath != "/" || value.Query.Length > 0 || value.Fragment.Length > 0)
            { problem = "The staging origin is an origin only: no sign-in, path, query or fragment."; return null; }
            // The text must be the origin and nothing else, so nothing rides along unparsed.
            string trimmed = text.Trim();
            string scheme = value.Scheme.ToLowerInvariant();
            if (scheme == "http")
            {
                // Plain HTTP only on this machine, and only on an explicit unprivileged port.
                string loop = LoopbackName(value);
                if (loop == null) { problem = "Plain http is accepted only for 127.0.0.1 or [::1]."; return null; }
                if (value.IsDefaultPort || value.Port < 1024) { problem = "A loopback staging origin names its port (1024 or higher)."; return null; }
                var local = new StagingMode("http", loop, value.Port, true);
                if (!SameText(trimmed, local.Origin)) { problem = "Write the staging origin exactly, for example " + local.Origin + "."; return null; }
                return local;
            }
            if (scheme == "https")
            {
                if (!value.IsDefaultPort || value.HostNameType != UriHostNameType.Dns)
                { problem = "A hosted staging origin is https on the default port with a DNS name."; return null; }
                string host = value.IdnHost.ToLowerInvariant();
                if (IsProductionHost(host)) { problem = host + " is a production host. Staging never points at production."; return null; }
                bool marked = false;
                // A label of the name, not its top-level domain: staging.example.dev counts, example.dev does not.
                string[] labels = host.Split('.');
                for (int i = 0; i < labels.Length - 1; i++) if (TestLabels.Contains(labels[i])) marked = true;
                if (!marked) { problem = "A hosted staging origin carries a test label in its name (for example staging.example.test)."; return null; }
                foreach (char c in host) if (!(char.IsLetterOrDigit(c) && c < 128) && c != '.' && c != '-') { problem = "Unsupported character in the staging host."; return null; }
                var hosted = new StagingMode("https", host, 443, false);
                if (!SameText(trimmed, hosted.Origin)) { problem = "Write the staging origin exactly, for example " + hosted.Origin + "."; return null; }
                return hosted;
            }
            problem = "The staging origin must be http (loopback) or https.";
            return null;
#else
            problem = "This is a release build of EquityNet. It opens mccluster.org only and has no staging mode.";
            return null;
#endif
        }

        // The two loopback addresses, in one spelling each. Not "localhost" (a name can be
        // re-pointed) and not the rest of 127.0.0.0/8.
        private static string LoopbackName(Uri value)
        {
            if (value.HostNameType == UriHostNameType.IPv4) return value.Host == "127.0.0.1" ? "127.0.0.1" : null;
            if (value.HostNameType != UriHostNameType.IPv6) return null;
            System.Net.IPAddress address;
            if (!System.Net.IPAddress.TryParse(value.DnsSafeHost, out address)) return null;
            return address.Equals(System.Net.IPAddress.IPv6Loopback) ? "[::1]" : null;
        }

        private static bool SameText(string given, string origin)
        {
            return string.Equals(given, origin, StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(given, origin + "/", StringComparison.OrdinalIgnoreCase);
        }

        private static Uri Clean(string text)
        {
            if (string.IsNullOrWhiteSpace(text) || text.Length > 8192 || text.IndexOf('\\') >= 0) return null;
            foreach (char c in text) if (char.IsControl(c)) return null;
            Uri value;
            if (!Uri.TryCreate(text.Trim(), UriKind.Absolute, out value)) return null;
            if (value.Scheme != Uri.UriSchemeHttp && value.Scheme != Uri.UriSchemeHttps) return null;
            return value;
        }

        // A navigation target in staging: any well-formed http(s) URL without credentials. Whether
        // the window may go there is Allows(), which is the exact-origin test.
        internal Uri Target(string text)
        {
            Uri value = Clean(text);
            if (value == null || !string.IsNullOrEmpty(value.UserInfo)) return null;
            return value;
        }

        internal bool Allows(Uri value)
        {
            if (value == null || !value.IsAbsoluteUri || !string.IsNullOrEmpty(value.UserInfo)) return false;
            if (!string.Equals(value.Scheme, Scheme, StringComparison.OrdinalIgnoreCase) || value.Port != Port) return false;
            string host = Loopback ? LoopbackName(value) : value.IdnHost;
            return host != null && string.Equals(host, Host, StringComparison.OrdinalIgnoreCase);
        }
    }
}
