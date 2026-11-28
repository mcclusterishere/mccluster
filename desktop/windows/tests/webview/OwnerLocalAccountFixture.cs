using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Microsoft.Web.WebView2.Core;

// Only the companion checkout's three first-party files and the two bounded account reads are served.
internal sealed class OwnerLocalAccountFixture
{
    internal const string Owner = "cc444444-4444-4444-8444-444444444444";
    internal const string Org = "cc555555-5555-4555-8555-555555555555";
    private readonly Dictionary<string, byte[]> assets = new Dictionary<string, byte[]>();
    internal bool Available = true, Member, CheckingLocalPage = true;
    internal int OwnerReads, WorkspaceReads, UnexpectedReads;

    internal OwnerLocalAccountFixture(string root)
    {
        foreach (string asset in new [] { "auth/owner-local.html", "js/control-room/owner-local.js", "js/backend.js" })
            assets.Add("/" + asset, File.ReadAllBytes(Path.Combine(root, asset.Replace('/', Path.DirectorySeparatorChar))));
    }

    // The test identity is an unsigned, synthetic three-part string understood solely by this intercepted fixture.
    internal const string SignIn = "(function(){var e=Math.floor(Date.now()/1000)+600;"
        + "var payload=btoa(JSON.stringify({sub:'" + Owner + "',session_id:'cc666666-6666-4666-8666-666666666666',exp:e})).replace(/=/g,'').replace(/\\+/g,'-').replace(/\\//g,'_');"
        + "localStorage.setItem('mccdb_session',JSON.stringify({access_token:'fixture.'+payload+'.invalid',expires_at:e}));"
        + "localStorage.setItem('mcc.control.org','" + Org + "');"
        + "window.dispatchEvent(new CustomEvent('mcc:auth-changed',{detail:{signed_in:true}}));})()";

    internal bool Respond(CoreWebView2Environment environment, CoreWebView2WebResourceRequestedEventArgs args)
    {
        var url = new Uri(args.Request.Uri);
        string method = args.Request.Method;
        byte[] asset;
        if (url.GetLeftPart(UriPartial.Authority) == "https://mccluster.org" && method == "GET" && assets.TryGetValue(url.AbsolutePath, out asset))
        {
            string mime = url.AbsolutePath.EndsWith(".js", StringComparison.Ordinal) ? "application/javascript" : "text/html";
            args.Response = environment.CreateWebResourceResponse(new MemoryStream(asset), 200, "OK", "Content-Type: " + mime + "; charset=utf-8\r\nCache-Control: no-store");
            return true;
        }
        if (url.GetLeftPart(UriPartial.Authority) != "https://api.mccluster.org")
        {
            if (CheckingLocalPage && url.AbsoluteUri != "https://mccluster.org/favicon.ico") UnexpectedReads++;
            return false;
        }
        string cors = "Content-Type: application/json\r\nAccess-Control-Allow-Origin: https://mccluster.org\r\nAccess-Control-Allow-Methods: GET, OPTIONS\r\nAccess-Control-Allow-Headers: Authorization, Content-Type, Cache-Control, Pragma\r\nCache-Control: no-store";
        bool status = url.PathAndQuery == "/v1/status";
        bool workspaces = url.PathAndQuery == "/v1/workspaces/me";
        int code = 403;
        string body = "{}";
        if (status || workspaces)
        {
            if (method == "OPTIONS") code = 204;
            else if (method == "GET")
            {
                if (status) OwnerReads++; else WorkspaceReads++;
                bool synthetic = args.Request.Headers.Contains("Authorization") && args.Request.Headers.GetHeader("Authorization").StartsWith("Bearer fixture.", StringComparison.Ordinal);
                code = !Available ? 503 : !synthetic || (status && Member) ? 403 : 200;
                if (code == 200) body = status
                    ? "{\"ok\":true,\"operator\":{\"id\":\"" + Owner + "\"}}"
                    : "{\"ok\":true,\"profile\":{\"id\":\"" + Owner + "\"},\"default_org_id\":\"" + Org +
                      "\",\"workspaces\":[{\"org_id\":\"" + Org + "\",\"slug\":\"mccluster\",\"kind\":\"studio\",\"role\":\"" +
                      (Member ? "member" : "owner") + "\",\"enabled\":true}]}";
            }
            else UnexpectedReads++;
        }
        else UnexpectedReads++;
        args.Response = environment.CreateWebResourceResponse(new MemoryStream(code == 204 ? new byte[0] : Encoding.UTF8.GetBytes(body)),
            code, code == 200 ? "OK" : code == 204 ? "No Content" : "Unavailable", cors);
        return true;
    }
}
