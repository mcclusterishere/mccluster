using System;
using System.Numerics;
using System.Security.Cryptography;
using System.Text;

namespace McClusterDesktop
{
    // Ed25519 (RFC 8032). .NET Framework 4.8 and this PC's bcrypt have no Ed25519,
    // so a Core receipt is checked here. Verify is what the desktop needs. Sign exists
    // so the tests can produce a receipt the same way Node's crypto.sign does.
    internal static class Ed25519
    {
        private static readonly BigInteger P = BigInteger.Pow(2, 255) - 19;
        private static readonly BigInteger L = BigInteger.Pow(2, 252) + BigInteger.Parse("27742317777372353535851937790883648493");
        private static readonly BigInteger D = BigInteger.Parse("37095705934669439343138083508754565189542113879843219016388785533085940283555");
        private static readonly BigInteger I = BigInteger.Parse("19681161376707505956807079304988542015446066515923890162744021073123829784752");
        private static readonly BigInteger Bx = BigInteger.Parse("15112221349535400772501151409588531511454012693041857206046113283949847762202");
        private static readonly BigInteger By = BigInteger.Parse("46316835694926478169428394003475163141307993866256225615783033603165251855960");
        private static readonly byte[] SpkiPrefix = new byte[] { 0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00 };

        private struct Point
        {
            public BigInteger X;
            public BigInteger Y;
            public Point(BigInteger x, BigInteger y) { X = x; Y = y; }
        }

        internal static byte[] PublicKey(byte[] seed)
        {
            if (seed == null || seed.Length != 32) throw new ArgumentException("Ed25519 seed must be 32 bytes");
            byte[] h = Sha512(seed);
            byte[] a = new byte[32];
            Buffer.BlockCopy(h, 0, a, 0, 32);
            Clamp(a);
            return Encode(ScalarMul(new Point(Bx, By), FromLe(a)));
        }

        internal static byte[] Sign(byte[] message, byte[] seed)
        {
            if (message == null) message = new byte[0];
            if (seed == null || seed.Length != 32) throw new ArgumentException("Ed25519 seed must be 32 bytes");
            byte[] h = Sha512(seed);
            byte[] aBytes = new byte[32];
            Buffer.BlockCopy(h, 0, aBytes, 0, 32);
            Clamp(aBytes);
            byte[] prefix = new byte[32];
            Buffer.BlockCopy(h, 32, prefix, 0, 32);
            byte[] A = Encode(ScalarMul(new Point(Bx, By), FromLe(aBytes)));
            byte[] rInput = Concat(prefix, message);
            BigInteger r = Mod(FromLe(Sha512(rInput)), L);
            byte[] R = Encode(ScalarMul(new Point(Bx, By), r));
            BigInteger k = Mod(FromLe(Sha512(Concat(R, A, message))), L);
            BigInteger S = Mod(r + Mod(k * FromLe(aBytes), L), L);
            byte[] sig = new byte[64];
            Buffer.BlockCopy(R, 0, sig, 0, 32);
            Buffer.BlockCopy(ToLe(S, 32), 0, sig, 32, 32);
            return sig;
        }

        internal static bool Verify(byte[] publicKey, byte[] signature, byte[] message)
        {
            if (publicKey == null || publicKey.Length != 32 || signature == null || signature.Length != 64) return false;
            if (message == null) message = new byte[0];
            BigInteger S = FromLe(Copy(signature, 32, 32));
            if (S < 0 || S >= L) return false;
            Point A;
            if (!TryDecode(publicKey, out A)) return false;
            Point R;
            byte[] rBytes = Copy(signature, 0, 32);
            if (!TryDecode(rBytes, out R)) return false;
            BigInteger k = Mod(FromLe(Sha512(Concat(rBytes, publicKey, message))), L);
            Point left = ScalarMul(new Point(Bx, By), S);
            Point right = Add(R, ScalarMul(A, k));
            return Mod(left.X, P) == Mod(right.X, P) && Mod(left.Y, P) == Mod(right.Y, P);
        }

        internal static byte[] Spki(byte[] publicKey)
        {
            if (publicKey == null || publicKey.Length != 32) throw new ArgumentException("Ed25519 public key must be 32 bytes");
            byte[] der = new byte[SpkiPrefix.Length + 32];
            Buffer.BlockCopy(SpkiPrefix, 0, der, 0, SpkiPrefix.Length);
            Buffer.BlockCopy(publicKey, 0, der, SpkiPrefix.Length, 32);
            return der;
        }

        internal static string Pem(byte[] publicKey)
        {
            string b64 = Convert.ToBase64String(Spki(publicKey));
            var sb = new StringBuilder();
            sb.Append("-----BEGIN PUBLIC KEY-----\n");
            for (int i = 0; i < b64.Length; i += 64)
            {
                int n = Math.Min(64, b64.Length - i);
                sb.Append(b64.Substring(i, n)).Append('\n');
            }
            sb.Append("-----END PUBLIC KEY-----\n");
            return sb.ToString();
        }

        // Same id the Core publishes: SHA-256 of the SPKI DER, first 32 hex characters.
        internal static string KeyId(byte[] publicKey)
        {
            return HexOf(Sha256(Spki(publicKey))).Substring(0, 32);
        }

        internal static bool TryParsePem(string pem, out byte[] publicKey)
        {
            publicKey = null;
            if (string.IsNullOrWhiteSpace(pem)) return false;
            var sb = new StringBuilder();
            string[] lines = pem.Replace("\r", "").Split('\n');
            bool body = false;
            foreach (string raw in lines)
            {
                string line = raw.Trim();
                if (line.StartsWith("-----BEGIN ", StringComparison.Ordinal)) { body = true; continue; }
                if (line.StartsWith("-----END ", StringComparison.Ordinal)) break;
                if (body) sb.Append(line);
            }
            if (sb.Length == 0)
            {
                foreach (char c in pem) if (!char.IsWhiteSpace(c)) sb.Append(c);
            }
            byte[] der;
            try { der = Convert.FromBase64String(sb.ToString()); }
            catch (FormatException) { return false; }
            if (der.Length != SpkiPrefix.Length + 32) return false;
            for (int i = 0; i < SpkiPrefix.Length; i++) if (der[i] != SpkiPrefix[i]) return false;
            publicKey = Copy(der, SpkiPrefix.Length, 32);
            Point ignored;
            return TryDecode(publicKey, out ignored);
        }

        // Null when the known vectors match Node and RFC 8032. Otherwise the first failure.
        internal static string SelfTest()
        {
            byte[] empty = new byte[0];
            byte[] pk1 = Hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
            byte[] sig1 = Hex("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b");
            if (!Verify(pk1, sig1, empty)) return "RFC 8032 test 1 did not verify";
            byte[] pk2 = Hex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c");
            byte[] sig2 = Hex("92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00");
            if (!Verify(pk2, sig2, new byte[] { 0x72 })) return "RFC 8032 test 2 did not verify";
            sig1[63] ^= 1;
            if (Verify(pk1, sig1, empty)) return "a flipped signature byte was accepted";
            byte[] seed = Hex("7104d75026adf27a6066bd8e74ddd02654a3a00d3db49aa197433eb7a36669c2");
            byte[] expectPub = Hex("6fdbe330c76dd9ef375f4bbcdc0e972c1908f3f308a5443310a8a85ea36ce7a9");
            byte[] expectSig = Hex("b51a7088e6162b39fd503a464e8569b633d21dd65aa37460fc4708917ea0bd08ba9f0165cb62de6eeac8afd01c68887b6a3f1e849c24aceff709ac77d7428b0e");
            byte[] msg = Encoding.UTF8.GetBytes("mccluster-ed25519-probe");
            byte[] pub = PublicKey(seed);
            if (!Same(pub, expectPub)) return "public key does not match Node";
            byte[] sig = Sign(msg, seed);
            if (!Same(sig, expectSig)) return "signature does not match Node";
            if (!Verify(pub, sig, msg)) return "a signature this code produced did not verify";
            return null;
        }

        private static void Clamp(byte[] a)
        {
            a[0] &= 248;
            a[31] &= 63;
            a[31] |= 64;
        }

        private static Point Add(Point p, Point q)
        {
            BigInteger x1 = p.X, y1 = p.Y, x2 = q.X, y2 = q.Y;
            BigInteger prod = Mod(D * Mod(Mod(x1 * x2, P) * Mod(y1 * y2, P), P), P);
            BigInteger x = Mod(Mod(Mod(x1 * y2, P) + Mod(y1 * x2, P), P) * Inverse(Mod(1 + prod, P)), P);
            BigInteger y = Mod(Mod(Mod(y1 * y2, P) + Mod(x1 * x2, P), P) * Inverse(Mod(1 - prod + P, P)), P);
            return new Point(x, y);
        }

        private static Point ScalarMul(Point p, BigInteger scalar)
        {
            Point result = new Point(BigInteger.Zero, BigInteger.One);
            Point q = p;
            BigInteger n = scalar;
            if (n < 0) n = Mod(n, L);
            while (n > 0)
            {
                if (!n.IsEven) result = Add(result, q);
                q = Add(q, q);
                n >>= 1;
            }
            return result;
        }

        private static bool TryDecode(byte[] raw, out Point point)
        {
            point = new Point();
            if (raw == null || raw.Length != 32) return false;
            byte[] copy = Copy(raw, 0, 32);
            int sign = (copy[31] >> 7) & 1;
            copy[31] &= 0x7f;
            BigInteger y = FromLe(copy);
            if (y < 0 || y >= P) return false;
            BigInteger y2 = Mod(y * y, P);
            BigInteger u = Mod(y2 - 1 + P, P);
            BigInteger v = Mod(Mod(D * y2, P) + 1, P);
            BigInteger x2 = Mod(u * Inverse(v), P);
            BigInteger x = BigInteger.ModPow(x2, (P + 3) / 8, P);
            if (Mod(x * x - x2, P) != 0) x = Mod(x * I, P);
            if (Mod(x * x - x2, P) != 0) return false;
            if (x.IsZero && sign == 1) return false;
            if ((x.IsEven ? 0 : 1) != sign) x = Mod(P - x, P);
            point = new Point(x, y);
            return true;
        }

        private static byte[] Encode(Point p)
        {
            BigInteger x = Mod(p.X, P);
            BigInteger y = Mod(p.Y, P);
            byte[] raw = ToLe(y, 32);
            if (!x.IsEven) raw[31] |= 0x80;
            return raw;
        }

        private static BigInteger Inverse(BigInteger a)
        {
            return BigInteger.ModPow(Mod(a, P), P - 2, P);
        }

        private static BigInteger Mod(BigInteger a, BigInteger m)
        {
            BigInteger r = a % m;
            return r < 0 ? r + m : r;
        }

        private static BigInteger FromLe(byte[] raw)
        {
            byte[] padded = new byte[raw.Length + 1];
            Buffer.BlockCopy(raw, 0, padded, 0, raw.Length);
            return new BigInteger(padded);
        }

        private static byte[] ToLe(BigInteger value, int size)
        {
            byte[] full = value.ToByteArray();
            byte[] raw = new byte[size];
            int n = Math.Min(size, full.Length);
            Buffer.BlockCopy(full, 0, raw, 0, n);
            return raw;
        }

        private static byte[] Sha512(byte[] data)
        {
            using (SHA512 sha = SHA512.Create()) return sha.ComputeHash(data);
        }

        private static byte[] Sha256(byte[] data)
        {
            using (SHA256 sha = SHA256.Create()) return sha.ComputeHash(data);
        }

        private static byte[] Concat(params byte[][] parts)
        {
            int n = 0;
            foreach (byte[] part in parts) n += part.Length;
            byte[] all = new byte[n];
            int o = 0;
            foreach (byte[] part in parts)
            {
                Buffer.BlockCopy(part, 0, all, o, part.Length);
                o += part.Length;
            }
            return all;
        }

        private static byte[] Copy(byte[] raw, int offset, int count)
        {
            byte[] part = new byte[count];
            Buffer.BlockCopy(raw, offset, part, 0, count);
            return part;
        }

        private static bool Same(byte[] a, byte[] b)
        {
            if (a == null || b == null || a.Length != b.Length) return false;
            for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
            return true;
        }

        private static string HexOf(byte[] raw)
        {
            var sb = new StringBuilder(raw.Length * 2);
            foreach (byte b in raw) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }

        private static byte[] Hex(string text)
        {
            byte[] raw = new byte[text.Length / 2];
            for (int i = 0; i < raw.Length; i++) raw[i] = Convert.ToByte(text.Substring(i * 2, 2), 16);
            return raw;
        }
    }
}
