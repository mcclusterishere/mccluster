# Copied unchanged from Claude's Ultimate Studio (desktop/windows/studio/production/ultimate/tls_selfsigned.py, commit 0bd2677ab).
"""A self-signed TLS certificate for the actor room, made with the standard library only (no OpenSSL on Prime).

Phone browsers only allow camera and microphone on a secure origin, so the room serves actors over HTTPS on the local
network. The certificate is self-signed for this PC's own addresses: each phone shows a one-time warning that the
director explains before the session. The key never leaves %LOCALAPPDATA%\\McCluster\\StudioRoom\\tls.
"""
import hashlib, ipaddress, os, secrets, time

E = 65537


def _is_probable_prime(n, rounds=40):
    if n < 2:
        return False
    for p in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
        if n % p == 0:
            return n == p
    d, r = n - 1, 0
    while d % 2 == 0:
        d //= 2
        r += 1
    for _ in range(rounds):
        a = secrets.randbelow(n - 3) + 2
        x = pow(a, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(r - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _prime(bits):
    while True:
        c = secrets.randbits(bits) | (1 << (bits - 1)) | (1 << (bits - 2)) | 1
        if c % E != 1 and _is_probable_prime(c):
            return c


def rsa_key(bits=2048):
    while True:
        p, q = _prime(bits // 2), _prime(bits // 2)
        if p == q:
            continue
        n, phi = p * q, (p - 1) * (q - 1)
        if n.bit_length() != bits:
            continue
        d = pow(E, -1, phi)
        return {"n": n, "e": E, "d": d, "p": p, "q": q, "dp": d % (p - 1), "dq": d % (q - 1), "qi": pow(q, -1, p)}


# ---------------------------------------------------------------- DER

def _len(n):
    if n < 0x80:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def tlv(tag, body):
    return bytes([tag]) + _len(len(body)) + body


def INT(v):
    b = v.to_bytes(max(1, (v.bit_length() + 8) // 8), "big", signed=False)
    if b[0] & 0x80:
        b = b"\x00" + b
    return tlv(0x02, b)


def SEQ(*items):
    return tlv(0x30, b"".join(items))


def SET(*items):
    return tlv(0x31, b"".join(items))


def OID(dotted):
    parts = [int(x) for x in dotted.split(".")]
    body = bytes([40 * parts[0] + parts[1]])
    for p in parts[2:]:
        enc = [p & 0x7F]
        p >>= 7
        while p:
            enc.append(0x80 | (p & 0x7F))
            p >>= 7
        body += bytes(reversed(enc))
    return tlv(0x06, body)


NULL = b"\x05\x00"


def BITS(b):
    return tlv(0x03, b"\x00" + b)


def OCTETS(b):
    return tlv(0x04, b)


def UTF8(s):
    return tlv(0x0C, s.encode("utf-8"))


def UTC(t):
    return tlv(0x17, time.strftime("%y%m%d%H%M%SZ", time.gmtime(t)).encode())


def EXPLICIT(n, body):
    return tlv(0xA0 + n, body)


SHA256_RSA = SEQ(OID("1.2.840.113549.1.1.11"), NULL)


def _name(cn):
    return SEQ(SET(SEQ(OID("2.5.4.3"), UTF8(cn))), SET(SEQ(OID("2.5.4.10"), UTF8("McCluster Studio (this PC only)"))))


def _sign(key, data):
    digest_info = SEQ(SEQ(OID("2.16.840.1.101.3.4.2.1"), NULL), OCTETS(hashlib.sha256(data).digest()))
    k = (key["n"].bit_length() + 7) // 8
    em = b"\x00\x01" + b"\xff" * (k - len(digest_info) - 3) + b"\x00" + digest_info
    m = int.from_bytes(em, "big")
    # CRT signing
    s1, s2 = pow(m, key["dp"], key["p"]), pow(m, key["dq"], key["q"])
    h = (key["qi"] * (s1 - s2)) % key["p"]
    s = s2 + h * key["q"]
    assert pow(s, key["e"], key["n"]) == m
    return s.to_bytes(k, "big")


def certificate(key, hosts, days=365):
    now = int(time.time()) - 3600
    sans = []
    for h in hosts:
        try:
            sans.append(tlv(0x87, ipaddress.ip_address(h).packed))
        except ValueError:
            sans.append(tlv(0x82, h.encode("ascii")))
    spki = SEQ(SEQ(OID("1.2.840.113549.1.1.1"), NULL), BITS(SEQ(INT(key["n"]), INT(key["e"]))))
    exts = SEQ(
        SEQ(OID("2.5.29.17"), OCTETS(SEQ(*sans))),
        SEQ(OID("2.5.29.19"), tlv(0x01, b"\xff"), OCTETS(SEQ())),
        SEQ(OID("2.5.29.37"), OCTETS(SEQ(OID("1.3.6.1.5.5.7.3.1")))),
    )
    tbs = SEQ(EXPLICIT(0, INT(2)), INT(secrets.randbits(63)), SHA256_RSA, _name("McCluster Studio room"),
              SEQ(UTC(now), UTC(now + days * 86400)), _name("McCluster Studio room"), spki, EXPLICIT(3, exts))
    return SEQ(tbs, SHA256_RSA, BITS(_sign(key, tbs)))


def _pem(label, der):
    import base64
    b = base64.b64encode(der).decode()
    return "-----BEGIN %s-----\n%s\n-----END %s-----\n" % (label, "\n".join(b[i:i + 64] for i in range(0, len(b), 64)), label)


def ensure(tls_dir, hosts):
    """Reuse the certificate while it covers every current address; otherwise make a new one."""
    os.makedirs(tls_dir, exist_ok=True)
    cert, keyf, meta = (os.path.join(tls_dir, n) for n in ("room.crt", "room.key", "hosts.txt"))
    want = sorted(set(hosts))
    if all(os.path.exists(p) for p in (cert, keyf, meta)):
        have = open(meta, encoding="utf-8").read().split()
        if set(want) <= set(have) and time.time() - os.path.getmtime(cert) < 300 * 86400:
            return cert, keyf
    key = rsa_key()
    der = certificate(key, want)
    priv = SEQ(INT(0), INT(key["n"]), INT(key["e"]), INT(key["d"]), INT(key["p"]), INT(key["q"]), INT(key["dp"]), INT(key["dq"]), INT(key["qi"]))
    with open(keyf, "w", encoding="ascii") as fh:
        fh.write(_pem("RSA PRIVATE KEY", priv))
    with open(cert, "w", encoding="ascii") as fh:
        fh.write(_pem("CERTIFICATE", der))
    with open(meta, "w", encoding="utf-8") as fh:
        fh.write("\n".join(want))
    return cert, keyf


def fingerprint(cert_path):
    import base64, re
    pem = open(cert_path, encoding="ascii").read()
    der = base64.b64decode("".join(re.findall(r"^[A-Za-z0-9+/=]+$", pem, re.M)))
    h = hashlib.sha256(der).hexdigest().upper()
    return ":".join(h[i:i + 2] for i in range(0, len(h), 2))
