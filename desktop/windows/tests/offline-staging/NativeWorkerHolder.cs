// STAGING ONLY: an ephemeral local child owns the Ed25519 key. Only a fixed
// challenge projection, its public SPKI, and signatures cross inherited pipes.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace McClusterDesktop
{
    internal sealed class NativeWorkerHolder : IDisposable
    {
        private readonly object gate = new object();
        private Process child;
        public string PublicKeySpki { get; private set; }
        public string KeySha256 { get; private set; }

        public NativeWorkerHolder(string nodeExecutable, string scriptPath)
        {
            var node = LocalFile(nodeExecutable, "node.exe");
            var script = LocalFile(scriptPath, "worker-holder.mjs");
            var info = new ProcessStartInfo {
                FileName = node, Arguments = "\"" + script + "\"", UseShellExecute = false,
                WorkingDirectory = Path.GetDirectoryName(script), CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            // E.g. NODE_OPTIONS can load code, and NODE_V8_COVERAGE can write files.
            foreach (string name in info.EnvironmentVariables.Keys.Cast<string>().ToArray())
                if (name.StartsWith("NODE_", StringComparison.OrdinalIgnoreCase)) info.EnvironmentVariables.Remove(name);
            try
            {
                child = Process.Start(info);
                if (child == null) throw new InvalidOperationException("Staging worker unavailable.");
                child.StandardInput.NewLine = "\n";
                child.BeginErrorReadLine();
                var ready = ReadLine();
                if (!ready.StartsWith("READY\t", StringComparison.Ordinal)) throw new InvalidDataException("Invalid staging worker greeting.");
                PublicKeySpki = ready.Substring(6);
                var der = PublicSpki(PublicKeySpki);
                if (der == null) throw new InvalidDataException("Invalid staging worker public key.");
                using (var sha = SHA256.Create())
                    KeySha256 = BitConverter.ToString(sha.ComputeHash(der)).Replace("-", "").ToLowerInvariant();
            }
            catch { Dispose(); throw; }
        }

        private static string LocalFile(string path, string name)
        {
            if (String.IsNullOrEmpty(path) || path.Length < 3 || path[1] != ':' ||
                !(path[2] == '\\' || path[2] == '/') || path.IndexOf('"') >= 0 ||
                !String.Equals(Path.GetFileName(path), name, StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("Expected the absolute path to the staging test dependency.");
            var full = Path.GetFullPath(path);
            if (!File.Exists(full)) throw new FileNotFoundException("Staging test dependency unavailable.");
            return full;
        }

        private static byte[] Decode(string text, int size)
        {
            if (text == null || text.Length != ((size + 2) / 3) * 4) return null;
            byte[] data;
            try { data = Convert.FromBase64String(text); } catch (FormatException) { return null; }
            return data.Length == size && Convert.ToBase64String(data) == text ? data : null;
        }

        private static byte[] PublicSpki(string value)
        {
            byte[] prefix = { 0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00 };
            var data = Decode(value, 44);
            return data != null && prefix.SequenceEqual(data.Take(prefix.Length)) ? data : null;
        }

        private string ReadLine()
        {
            var read = child.StandardOutput.ReadLineAsync();
            if (!read.Wait(5000)) throw new IOException("Staging worker response timed out.");
            string line = read.Result;
            if (String.IsNullOrEmpty(line) || line.Length > 160) throw new IOException("Invalid staging worker response.");
            return line;
        }

        private string Call(string command, string[] fields)
        {
            lock (gate)
            {
                if (child == null) throw new ObjectDisposedException("NativeWorkerHolder");
                try
                {
                    child.StandardInput.WriteLine(command + "\t" + String.Join("\t", fields));
                    child.StandardInput.Flush();
                    return ReadLine();
                }
                catch { Dispose(); throw; }
            }
        }

        private static bool SafeFields(string[] fields, int count)
        {
            return fields != null && fields.Length == count && fields.All(field =>
                !String.IsNullOrEmpty(field) && field.Length <= 96 && field.All(c => c >= '!' && c <= '~'));
        }

        private byte[] Sign(string op, int count, string[] fields)
        {
            if (!SafeFields(fields, count)) throw new InvalidOperationException("Staging worker refused the challenge.");
            var value = Call(op, fields);
            var signature = value.StartsWith("SIG\t", StringComparison.Ordinal) ? Decode(value.Substring(4), 64) : null;
            if (signature == null) throw new InvalidOperationException("Staging worker refused the challenge.");
            return signature;
        }

        private bool Verify(string op, int count, string pin, string[] fields, byte[] signature)
        {
            if (PublicSpki(pin) == null || !SafeFields(fields, count) || signature == null || signature.Length != 64) return false;
            var request = new[] { pin, Convert.ToBase64String(signature) }.Concat(fields).ToArray();
            return Call(op, request) == "OK";
        }

        public byte[] SignIssuance(string[] fields) { return Sign("issue", 14, fields); }
        public byte[] SignOperation(string[] fields) { return Sign("operation", 10, fields); }
        public bool VerifyIssuance(string pinnedSpki, string[] fields, byte[] signature)
        { return Verify("verify-issue", 14, pinnedSpki, fields, signature); }
        public bool VerifyOperation(string pinnedSpki, string[] fields, byte[] signature)
        { return Verify("verify-operation", 10, pinnedSpki, fields, signature); }

        public void Dispose()
        {
            lock (gate)
            {
                if (child == null) return;
                var process = child;
                child = null;
                try
                {
                    process.StandardInput.Close();
                    if (!process.WaitForExit(1000)) { process.Kill(); process.WaitForExit(1000); }
                }
                catch (InvalidOperationException) { }
                catch (IOException) { if (!process.HasExited) process.Kill(); }
                finally { process.Dispose(); }
            }
        }
    }
}
