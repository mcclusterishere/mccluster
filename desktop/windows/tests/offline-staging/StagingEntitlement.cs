// Compiled only into the disposable Windows staging fixture. No production keys or services.
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace McClusterDesktop
{
    internal enum StagingProbeResult { Unknown, Verified, TransportLost, Denied }

    // Snapshot from the fixture's two independent account probes and protected local session.
    // TransportLost must come from a definite network error, never an arbitrary HTTP response.
    internal sealed class StagingAccountProbe
    {
        internal StagingProbeResult Status, Workspace;
        internal string OwnerId, WorkspaceOwnerId, OrganizationId, SessionId;
        internal bool HouseOwner, EnabledOrganization, RecentAuthentication, WorkerEligible, AssignmentActive;
        internal DateTime ExpiresUtc, BindingExpiresUtc;
        internal bool Online { get { return Status == StagingProbeResult.Verified && Workspace == StagingProbeResult.Verified; } }
        internal bool Offline { get { return Status == StagingProbeResult.TransportLost && Workspace == StagingProbeResult.TransportLost; } }
    }

    internal static class StagingWire
    {
        internal const string Issue = "McCluster offline issuance proof v1", Use = "McCluster offline local proof v1";
        internal const string Audience = "mccluster.windows.prime-local", Scopes = "chat.send,history.read", Model = "qwen2.5:0.5b";
        internal const long Lifetime = 900000, ChallengeLifetime = 10000;
        internal static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        internal static void Require(bool ok, string error) { if (!ok) throw new InvalidOperationException(error); }
        internal static long Millis(DateTime utc)
        {
            Require(utc.Kind == DateTimeKind.Utc && utc >= Epoch, "A current UTC time is required.");
            return (utc.Ticks - Epoch.Ticks) / TimeSpan.TicksPerMillisecond;
        }
        internal static string Number(long value) { return value.ToString(CultureInfo.InvariantCulture); }
        internal static bool Id(string value)
        {
            Guid id;
            return Guid.TryParseExact(value, "D", out id) && id != Guid.Empty && value == id.ToString("D");
        }
        internal static string Nonce()
        {
            byte[] bytes = new byte[32];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            return Hex(bytes);
        }
        internal static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant(); }
        internal static string Hash(byte[] bytes) { using (var hash = SHA256.Create()) return Hex(hash.ComputeHash(bytes)); }
        internal static byte[] Transcript(string domain, string role, string[] fields)
        {
            // All signed fields are constructed from known, bounded ASCII atoms. Raw chat always enters as a digest.
            Require(fields.All(s => !string.IsNullOrEmpty(s) && s.Length <= 120 && s.All(c => c >= 33 && c <= 126)), "Invalid staging transcript field.");
            return Encoding.UTF8.GetBytes(string.Join("\n", new[] { domain, role }.Concat(fields)));
        }
        internal static string ContentHash(string text) { return Hash(new UTF8Encoding(false, true).GetBytes(text)); }
    }

    // The public key uses DER SubjectPublicKeyInfo (P-256, uncompressed point).
    // Only the public CNG blob is retained outside the CNG signing handle.
    internal sealed class StagingKey : IDisposable
    {
        private readonly ECDsaCng signer;
        internal readonly byte[] PublicBlob;
        internal readonly string Fingerprint;
        internal readonly bool NonExportable;
        internal StagingKey()
        {
            var options = new CngKeyCreationParameters { ExportPolicy = CngExportPolicies.None };
            using (var key = CngKey.Create(CngAlgorithm.ECDsaP256, null, options))
            {
                StagingWire.Require(key.IsEphemeral && key.ExportPolicy == CngExportPolicies.None, "An ephemeral non-exportable profile key is required.");
                try
                {
                    byte[] unexpected = key.Export(CngKeyBlobFormat.EccPrivateBlob);
                    Array.Clear(unexpected, 0, unexpected.Length);
                    throw new InvalidOperationException("CNG allowed private export; staging is locked.");
                }
                catch (CryptographicException) { NonExportable = true; }
                signer = new ECDsaCng(key) { HashAlgorithm = CngAlgorithm.Sha256 };
                PublicBlob = key.Export(CngKeyBlobFormat.EccPublicBlob);
            }
            StagingWire.Require(PublicBlob.Length == 72 && BitConverter.ToUInt32(PublicBlob, 0) == 0x31534345 && BitConverter.ToUInt32(PublicBlob, 4) == 32, "Unexpected P-256 public key.");
            byte[] prefix = Convert.FromBase64String("MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE");
            Fingerprint = StagingWire.Hash(prefix.Concat(PublicBlob.Skip(8)).ToArray());
        }
        internal byte[] Sign(byte[] bytes) { return signer.SignData(bytes); }
        internal static bool Verify(byte[] publicBlob, byte[] bytes, byte[] signature)
        {
            if (signature == null || signature.Length != 64) return false;
            using (var key = CngKey.Import(publicBlob, CngKeyBlobFormat.EccPublicBlob))
            using (var verifier = new ECDsaCng(key) { HashAlgorithm = CngAlgorithm.Sha256 })
                return verifier.VerifyData(bytes, signature);
        }
        public void Dispose() { signer.Dispose(); }
    }

    internal sealed class StagingProfile : IDisposable
    {
        private static readonly byte[] Entropy = Encoding.ASCII.GetBytes("McCluster staging profile ID v1");
        private readonly string identityPath;
        private readonly StagingKey key;
        internal readonly string Id;
        internal string KeySha256 { get { return key.Fingerprint; } }
        internal bool NonExportable { get { return key.NonExportable; } }
        internal byte[] PublicBlob { get { return (byte[])key.PublicBlob.Clone(); } }
        internal StagingProfile(string freshFixtureDirectory)
        {
            string dir = Path.GetFullPath(freshFixtureDirectory);
            Directory.CreateDirectory(dir);
            StagingWire.Require((File.GetAttributes(dir) & FileAttributes.ReparsePoint) == 0, "A real staging profile directory is required.");
            identityPath = Path.Combine(dir, "offline-staging-profile-id.v1.dpapi");
            if (!File.Exists(identityPath))
            {
                byte[] data = ProtectedData.Protect(Guid.NewGuid().ToByteArray(), Entropy, DataProtectionScope.CurrentUser);
                using (var stream = new FileStream(identityPath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    stream.Write(data, 0, data.Length);
            }
            Id = ReadIdentity();
            key = new StagingKey();
        }
        private string ReadIdentity()
        {
            var file = new FileInfo(identityPath);
            StagingWire.Require(file.Exists && (file.Attributes & FileAttributes.ReparsePoint) == 0 && file.Length > 0 && file.Length <= 4096, "Staging profile identity unavailable.");
            byte[] plain = ProtectedData.Unprotect(File.ReadAllBytes(identityPath), Entropy, DataProtectionScope.CurrentUser);
            try { return new Guid(plain).ToString("D"); }
            finally { Array.Clear(plain, 0, plain.Length); }
        }
        internal byte[] Prove(string domain, string[] challenge)
        {
            StagingWire.Require(domain == StagingWire.Issue || domain == StagingWire.Use, "Unsupported profile proof.");
            StagingWire.Require(ReadIdentity() == Id, "Staging profile identity changed.");
            return key.Sign(StagingWire.Transcript(domain, "profile", challenge));
        }
        public void Dispose() { key.Dispose(); }
    }

    // This typed in-memory packet has exactly one canonical layout. The fixture never accepts arbitrary JSON/JWT.
    internal sealed class StagingGrant
    {
        internal readonly string Id, Owner, Org, Node, WorkerHash, Profile, ProfileHash, Session, Process, Kid;
        internal readonly long Issued, Expires;
        internal readonly byte[] Signature;
        internal StagingGrant(StagingIssuer issuer, string session, string process, long issued, long expires, StagingKey signer)
        {
            Id = Guid.NewGuid().ToString("D"); Owner = issuer.Owner; Org = issuer.Org; Node = issuer.Node;
            WorkerHash = issuer.WorkerHash; Profile = issuer.Profile; ProfileHash = issuer.ProfileHash;
            Session = session; Process = process; Kid = signer.Fingerprint; Issued = issued; Expires = expires;
            Signature = signer.Sign(Body());
        }
        internal byte[] Body()
        {
            return StagingWire.Transcript("McCluster offline owner entitlement v1", "issuer", new[] {
                "1", "ES256", StagingWire.Audience, Kid, Id, Owner, Org, Node, WorkerHash, Profile, ProfileHash,
                Session, "1", Process, StagingWire.Scopes, StagingWire.Number(Issued), StagingWire.Number(Expires) });
        }
        internal string Digest() { return StagingWire.Hash(Body().Concat(Signature).ToArray()); }
    }

    // Disposable fixture issuer with one preassigned human, org, installation and enrolled-worker key.
    // No implicit binding from the caller and no externally callable signing operation.
    internal sealed class StagingIssuer : IDisposable
    {
        private readonly object sync = new object();
        private readonly StagingKey key = new StagingKey();
        private readonly byte[] profilePublic;
        internal readonly string Owner, Org, Node, WorkerHash, WorkerPublic, Profile, ProfileHash;
        private string[] exchange;
        private long started, deadline;
        private bool revoked;
        internal string KeyId { get { return key.Fingerprint; } }
        internal byte[] VerificationKey { get { return (byte[])key.PublicBlob.Clone(); } }
        internal StagingIssuer(string assignedOwnerId, string assignedOrgId, StagingProfile pinnedProfile, NativeWorkerHolder pinnedWorker)
        {
            StagingWire.Require(StagingWire.Id(assignedOwnerId) && StagingWire.Id(assignedOrgId), "Invalid assignment.");
            Owner = assignedOwnerId; Org = assignedOrgId; Profile = pinnedProfile.Id;
            ProfileHash = pinnedProfile.KeySha256; profilePublic = pinnedProfile.PublicBlob;
            WorkerPublic = pinnedWorker.PublicKeySpki; WorkerHash = StagingWire.Hash(Convert.FromBase64String(WorkerPublic));
            StagingWire.Require(WorkerHash == pinnedWorker.KeySha256, "Invalid worker registry fingerprint.");
            Node = "node_" + WorkerHash.Substring(0, 32);
        }
        internal void RequireLive(StagingAccountProbe snapshot, string session, long now, bool issuance)
        {
            lock (sync)
            {
                StagingWire.Require(!revoked && snapshot != null && snapshot.Online && snapshot.OwnerId == Owner &&
                    snapshot.WorkspaceOwnerId == Owner && snapshot.OrganizationId == Org && StagingWire.Id(session) &&
                    snapshot.SessionId == session && snapshot.HouseOwner && snapshot.EnabledOrganization &&
                    (!issuance || snapshot.RecentAuthentication) && snapshot.AssignmentActive && snapshot.WorkerEligible &&
                    now < StagingWire.Millis(snapshot.ExpiresUtc) && now < StagingWire.Millis(snapshot.BindingExpiresUtc), "Live owner or device assignment refused.");
            }
        }
        internal string[] Begin(string process, StagingAccountProbe snapshot, long now)
        {
            lock (sync)
            {
                RequireLive(snapshot, snapshot.SessionId, now, true);
                started = now;
                deadline = Math.Min(now + StagingWire.ChallengeLifetime, Math.Min(StagingWire.Millis(snapshot.ExpiresUtc), StagingWire.Millis(snapshot.BindingExpiresUtc)));
                exchange = new[] { StagingWire.Nonce(), StagingWire.Audience, process, Owner, Org, Node, WorkerHash,
                    Profile, ProfileHash, snapshot.SessionId, "1", StagingWire.Scopes, StagingWire.Number(StagingWire.Lifetime), StagingWire.Number(deadline) };
                return (string[])exchange.Clone();
            }
        }
        internal StagingGrant Finish(string[] challenge, byte[] profileProof, byte[] workerProof, NativeWorkerHolder verifier, StagingAccountProbe snapshot, long now)
        {
            lock (sync)
            {
                string[] expected = exchange; exchange = null;
                StagingWire.Require(expected != null && expected.SequenceEqual(challenge) && now >= started && now < deadline, "Spent or expired issuance nonce.");
                RequireLive(snapshot, expected[9], now, true);
                StagingWire.Require(StagingKey.Verify(profilePublic, StagingWire.Transcript(StagingWire.Issue, "profile", expected), profileProof)
                    && verifier.VerifyIssuance(WorkerPublic, expected, workerProof), "Issuance holder proof refused.");
                long expires = Math.Min(now + StagingWire.Lifetime, Math.Min(StagingWire.Millis(snapshot.ExpiresUtc), StagingWire.Millis(snapshot.BindingExpiresUtc)));
                return new StagingGrant(this, expected[9], expected[2], now, expires, key);
            }
        }
        internal void Revoke() { lock (sync) { revoked = true; exchange = null; } }
        public void Dispose() { lock (sync) { Revoke(); key.Dispose(); } }
    }

