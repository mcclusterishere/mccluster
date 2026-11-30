/* THE STUDIO SETUP SCRIPTS, held to what can be checked without the machines.

   core/windows/mccluster-studio.ps1 (the laptop), scripts/setup-studio-ovh.sh (the OVH server)
   and scripts/setup-studio-mac.sh (an optional Mac) install the free local tools McCluster
   Studio uses (docs/control-plane/DESKTOP-VIDEO-STUDIO.md). Static checks, always:

   (a) the Windows switches the guide names exist, with SupportsShouldProcess and the library
       guard the pwsh tests rely on;
   (b) nothing is evaluated from the network (no Invoke-Expression, iex, DownloadString,
       DownloadFile, Start-BitsTransfer, or curl piped into a shell), and every download address
       is one of the pinned release hosts;
   (c) every pinned file carries a 64-hex SHA-256, the same digest in every script that pins it;
   (d) the shell scripts are dry runs unless --install is given;
   (e) no private strings (user path, UNC host, e-mail, non-loopback IPv4) and no AI vendor or
       model names in the scripts, the Windows tests or the guide.

   bash -n, the PowerShell parse and core/windows/tests/mccluster-studio.tests.ps1 run only where
   bash or pwsh is executable (MCCLUSTER_PWSH may name the binary). Where none is, that subtest
   SKIPS and says so: it is not a pass. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PS = "core/windows/mccluster-studio.ps1";
const PS_TESTS = "core/windows/tests/mccluster-studio.tests.ps1";
const OVH = "scripts/setup-studio-ovh.sh";
const MAC = "scripts/setup-studio-mac.sh";
const GUIDE = "docs/control-plane/DESKTOP-VIDEO-STUDIO.md";
const read = (f) => readFileSync(join(ROOT, f), "utf8");

const PRIVATE_STRINGS = /[A-Za-z]:\\{1,2}Users\\{1,2}|(?<![\\\w])\\\\[A-Za-z0-9]|@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b(?!127\.0\.0\.1\b)\d{1,3}(?:\.\d{1,3}){3}\b/;
const reversed = (s) => [...s].reverse().join("");
const VENDOR_NAMES = new RegExp(`\\b(?:${["edualC", "ciporhtnA", "IAnepO", "TPGtahC", "supO", "tennoS", "inimeG", "korG"].map(reversed).join("|")}|${reversed("TPG")}-?\\d)\\b`, "i");
const ALLOWED_HOSTS = new Set(["download.blender.org", "github.com", "127.0.0.1"]);
const ALLOWED_GITHUB = [/^\/xinntao\/Real-ESRGAN\/releases\/download\//, /^\/nihui\/rife-ncnn-vulkan\/releases\/download\//, /^\/thewh1teagle\/kokoro-onnx\/releases\/download\//];

test("(a) the Windows script has the switches the guide names, ShouldProcess and the library guard", () => {
  const ps = read(PS);
  const guide = read(GUIDE);
  assert.match(ps, /\[CmdletBinding\(SupportsShouldProcess = \$true\)\]/);
  for (const name of ["Report", "Install", "Enable", "Nightly", "Bench"]) {
    assert.match(ps, new RegExp(`\\[switch\\]\\$${name}\\b`), `switch -${name}`);
    if (name !== "Report") assert.ok(guide.includes(`-${name}`), `guide names -${name}`);
  }
  for (const name of ["RepoPath", "StateRoot", "WorkDir", "At", "Until"]) assert.match(ps, new RegExp(`\\$${name}\\b`), `parameter -${name}`);
  assert.match(ps, /if \(\$env:MCCLUSTER_STUDIO_PS_LIBRARY -eq '1'\) \{ return \}/);
});

test("(b) nothing is evaluated from the network and downloads come only from the pinned hosts", () => {
  for (const file of [PS, OVH, MAC]) {
    const text = read(file);
    assert.doesNotMatch(text, /\b(?:Invoke-Expression|iex|DownloadString|DownloadFile|Start-BitsTransfer)\b/i, file);
    assert.doesNotMatch(text, /curl[^\n|]*\|\s*(?:ba|z)?sh\b/, `${file}: no curl piped into a shell`);
    for (const match of text.matchAll(/https?:\/\/[^\s'"`)]+/g)) {
      const literal = match[0].replace(/\$\{?[A-Za-z_]+\}?.*$/, "").replace(/\{\d\}.*$/, "");
      const url = new URL(literal);
      assert.ok(ALLOWED_HOSTS.has(url.hostname), `${file}: ${match[0]}`);
      if (url.hostname === "github.com") assert.ok(ALLOWED_GITHUB.some((re) => re.test(url.pathname)), `${file}: ${match[0]}`);
      if (url.protocol === "http:") assert.equal(url.hostname, "127.0.0.1", `${file}: plain http only on loopback`);
    }
  }
});

test("(c) pinned files carry the same SHA-256 everywhere they are pinned", () => {
  const ps = read(PS);
  const ovh = read(OVH);
  const mac = read(MAC);
  const kokoroModel = "6e742170d309016e5891a994e1ce1559c702a2ccd0075e67ef7157974f6406cb";
  const kokoroVoices = "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d";
  for (const [name, text] of [[PS, ps], [OVH, ovh], [MAC, mac]]) {
    // Get-FileHash prints upper-case hex; sha256sum and shasum print lower-case.
    assert.ok(text.toLowerCase().includes(kokoroModel), `${name} pins the Kokoro model`);
    assert.ok(text.toLowerCase().includes(kokoroVoices), `${name} pins the Kokoro voices`);
    assert.match(text, /kokoro-onnx==0\.6\.1/, `${name} pins kokoro-onnx`);
    assert.match(text, /soundfile==0\.14\.0/, `${name} pins soundfile`);
  }
  const psPins = [...ps.matchAll(/Sha256 = '([0-9A-Fa-f]+)'/g)].map((m) => m[1].toLowerCase());
  assert.ok(psPins.length >= 4, "Windows pins Real-ESRGAN, RIFE and both Kokoro files");
  for (const sha of psPins) assert.match(sha, /^[0-9a-f]{64}$/);
  const macPins = [...mac.matchAll(/_SHA="([0-9a-f]*)"/g)].map((m) => m[1]);
  assert.ok(macPins.length >= 4, "the Mac pins Real-ESRGAN, RIFE and both Kokoro files");
  for (const sha of macPins) assert.match(sha, /^[0-9a-f]{64}$/);
  // Blender is checked against Blender's own published .sha256 file, never skipped.
  assert.match(ps, /blender-\{1\}\.sha256/);
  assert.match(ovh, /sha256sum -c/);
});

test("(d) the shell scripts change nothing without --install", () => {
  for (const file of [OVH, MAC]) {
    const text = read(file);
    assert.match(text, /^INSTALL=0$/m, file);
    assert.match(text, /--install\) INSTALL=1/, file);
    assert.match(text, /Dry run\. Nothing changes\./, file);
    // every top-level apt, brew, venv or mkdir step goes through do_or_say (indented ones sit inside an install branch)
    for (const line of text.split("\n")) {
      if (/^(?:apt-get|brew|python3 -m venv|mkdir)\b/.test(line)) assert.fail(`${file}: unguarded step: ${line.trim()}`);
    }
  }
  assert.match(read(OVH), /--install must run as root/);
});

test("(e) no private strings or vendor names in the scripts, the Windows tests or the guide", () => {
  for (const file of [PS, PS_TESTS, OVH, MAC, GUIDE, "core/studio/comfy/README.md"]) {
    const text = read(file);
    const priv = text.match(PRIVATE_STRINGS);
    assert.equal(priv, null, `${file}: private string ${priv?.[0]}`);
    const vendor = text.match(VENDOR_NAMES);
    assert.equal(vendor, null, `${file}: vendor name ${vendor?.[0]}`);
  }
});

function works(binary, args) {
  if (!binary) return false;
  const probe = spawnSync(binary, args, { stdio: "ignore" });
  return probe.status === 0;
}

test("bash -n on the shell scripts, and a dry run of the server script", (t) => {
  if (!works("bash", ["-c", "exit 0"])) { t.skip("studio-setup-scripts: bash not available, shell checks skipped (unverified here)"); return; }
  for (const file of [OVH, MAC]) {
    const script = join(ROOT, file);
    const r = spawnSync("bash", ["-n", script], { encoding: "utf8" });
    assert.equal(r.status, 0, `${file}: ${r.stderr}`);
  }
  const dry = spawnSync("bash", [join(ROOT, OVH), "--nightly"], { encoding: "utf8" });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /would run: apt-get update/);
  assert.match(dry.stdout, /would write \/etc\/cron\.d\/mccluster-studio/);
  assert.match(dry.stdout, /skipped in a dry run/);
});

test("the PowerShell script parses and its pure-helper tests pass", (t) => {
  const pwsh = [process.env.MCCLUSTER_PWSH, "pwsh"].find((p) => works(p, ["-NoProfile", "-Command", "exit 0"]));
  if (!pwsh) { t.skip("studio-setup-scripts: pwsh not available, PowerShell tests skipped (unverified here)"); return; }
  const script = join(ROOT, PS).replace(/'/g, "''");
  const parse = spawnSync(pwsh, ["-NoProfile", "-NonInteractive", "-Command",
    `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${script}', [ref]$null, [ref]$e); if ($e.Count) { $e | ForEach-Object { $_.ToString() }; exit 1 }`], { encoding: "utf8" });
  assert.equal(parse.status, 0, parse.stdout + parse.stderr);
  const run = spawnSync(pwsh, ["-NoProfile", "-NonInteractive", "-File", join(ROOT, PS_TESTS)], { encoding: "utf8", cwd: ROOT });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});
