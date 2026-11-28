using System;
using McClusterDesktop;

internal static class WorkerHolderSmoke
{
    private static void Require(bool yes) { if (!yes) throw new Exception("Disposable holder contract failed."); }
    private static string Id() { return Guid.NewGuid().ToString("D"); }
    private static void Refused(Action action) {
        try { action(); } catch (InvalidOperationException) { return; }
        throw new Exception("Invalid worker command was accepted.");
    }
    public static int Main(string[] args) {
        using (var a = new NativeWorkerHolder(args[0], args[1]))
        using (var b = new NativeWorkerHolder(args[0], args[1]))
        {
            string node = "node_" + a.KeySha256.Substring(0,32), hex = new String('a',64);
            string[] issue = { hex, "mccluster.windows.prime-local", Id(), Id(), Id(), node, a.KeySha256, Id(), hex, Id(),
                "1", "chat.send,history.read", "900000", "1800000000123" };
            var p = a.SignIssuance(issue);
            Require(a.PublicKeySpki != b.PublicKeySpki && b.VerifyIssuance(a.PublicKeySpki,issue,p));
            Require(!a.VerifyIssuance(b.PublicKeySpki,issue,p));
            Refused(delegate { b.SignIssuance(issue); });
            string[] op = { hex, hex, Id(), "chat.send", "prime-local", node, Id(), "qwen2.5:0.5b", hex, "1800000000123" };
            var s = a.SignOperation(op);
            Require(b.VerifyOperation(a.PublicKeySpki,op,s) && !a.VerifyOperation(b.PublicKeySpki,op,s));
            op[3] = "history.read"; op[7] = "-";
            Require(!b.VerifyOperation(a.PublicKeySpki,op,s));
            Require(b.VerifyOperation(a.PublicKeySpki,op,a.SignOperation(op)));
            op[4] = "prime-local\nissue";
            Refused(delegate { a.SignOperation(op); });
        }
        Console.WriteLine("C# 5 worker wrapper passed issuance, send, history, foreign holder, cross-action and framing checks.");
        return 0;
    }
}
