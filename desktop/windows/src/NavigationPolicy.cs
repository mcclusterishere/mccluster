using System;
using System.Collections.Generic;

namespace McClusterDesktop
{
    // Written in the C# 5 subset so the in-box .NET Framework compiler
    // (C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe) and the .NET SDK
    // build the same source. No expression-bodied members, no "?.", no "out var".
    internal static class NavigationPolicy
    {
        internal const string Home = "https://mccluster.org/";
        internal const string World = "https://mccluster.org/mnet.html";
        internal const string OwnerChat = "https://mccluster.org/control.html#home:ask";
        internal const string OwnerLocal = "https://mccluster.org/auth/owner-local.html";
        internal const string OwnerProjects = "https://mccluster.org/control.html#create:projects";

        private static readonly HashSet<string> FirstParty = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "mccluster.org",
            "matthew.mccluster.org",
            "humanuprise.com"
        };

        // Production unless this launch chose staging (StagingMode). It is set at most once, before
        // any window exists, and never cleared: a process is in one environment for its whole life.
        private static StagingMode staging;
        internal static StagingMode Staging { get { return staging; } }

        internal static void EnterStaging(StagingMode mode)
        {
            if (mode == null) throw new ArgumentNullException("mode");
            if (staging != null) throw new InvalidOperationException("The environment is chosen once per launch.");
            staging = mode;
        }

        // The pages native controls may open, in the environment this launch runs in.
        internal static string HomeUrl { get { return staging == null ? Home : staging.Home; } }
        internal static string OwnerChatUrl { get { return staging == null ? OwnerChat : staging.OwnerChat; } }
        internal static string OwnerLocalUrl { get { return staging == null ? OwnerLocal : staging.OwnerLocal; } }
        internal static string OwnerProjectsUrl { get { return staging == null ? OwnerProjects : staging.OwnerProjects; } }

        // Native panel actions select a page. All account and turn data stays
        // inside that page's first-party session.
        internal static bool IsPanelDestination(string url)
        {
            return url == HomeUrl || url == OwnerChatUrl || url == OwnerLocalUrl || url == OwnerProjectsUrl;
        }

        // What a navigation or new-window request is asking for. Production accepts only standard
        // https targets; staging also has to read its own loopback http origin.
        internal static Uri WindowTarget(string text)
        {
            return staging == null ? HttpsTarget(text) : staging.Target(text);
        }

        // Whether the window itself may load it. In staging that is the one exact origin and
        // nothing else: not production, not a provider sign-in page.
        internal static bool AllowedInWindow(Uri value)
        {
            if (value == null) return false;
            return staging == null ? (IsFirstParty(value) || IsProviderLogin(value)) : staging.Allows(value);
        }

        internal static bool MayRequestPermissions(Uri value)
        {
            return staging == null ? IsFirstParty(value) : staging.Allows(value);
        }

        // Staging never hands a page to the default browser, where production sessions live.
        internal static bool MayOfferExternalBrowser { get { return staging == null; } }

        internal static Uri HttpsTarget(string text)
        {
            if (string.IsNullOrWhiteSpace(text) || text.Length > 8192 || text.IndexOf('\\') >= 0)
                return null;
            foreach (char c in text)
                if (char.IsControl(c)) return null;

            Uri target;
            if (!Uri.TryCreate(text, UriKind.Absolute, out target) ||
                !string.Equals(target.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase) ||
                !target.IsDefaultPort || !string.IsNullOrEmpty(target.UserInfo) ||
                target.HostNameType != UriHostNameType.Dns)
                return null;
            return target;
        }

        internal static bool IsFirstParty(Uri value)
        {
            return value != null && FirstParty.Contains(value.IdnHost);
        }

        internal static bool IsProviderLogin(Uri value)
        {
            if (value == null) return false;
            string host = value.IdnHost;
            return string.Equals(host, "accounts.google.com", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(host, "appleid.apple.com", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(host, "www.facebook.com", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(host, "twitter.com", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(host, "x.com", StringComparison.OrdinalIgnoreCase) ||
                   (string.Equals(host, "zmnhbrjyhxzhkxmhkexs.supabase.co", StringComparison.OrdinalIgnoreCase) &&
                    value.AbsolutePath.StartsWith("/auth/", StringComparison.OrdinalIgnoreCase));
        }

        internal static Uri BrowserPage(string current)
        {
            if (staging != null)
            {
                Uri page = staging.Target(current);
                return new Uri(staging.Allows(page) ? page.GetLeftPart(UriPartial.Path) : staging.Home);
            }
            Uri value = HttpsTarget(current);
            if (!IsFirstParty(value)) return new Uri(Home);
            return new Uri(value.GetLeftPart(UriPartial.Path));
        }
    }
}
