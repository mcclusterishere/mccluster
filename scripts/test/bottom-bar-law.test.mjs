/* THE BOTTOM BAR IS THE OWNER'S DESIGN: AGENTS.md → Hard rules → 16, record docs/control-plane/BOTTOM-BAR-LAW.md.
   This test does not judge taste. It makes a silent change to the bar impossible: the bar's files are pinned by
   hash in data/design/bottom-bar-lock.json, and a change passes only with a new entry there that names the owner's
   words or the defect it fixes inside the design. It also pins the facts of the design that a file can show. */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const lock = JSON.parse(read("data/design/bottom-bar-lock.json"));
const css = read("css/installed-app-dock.css");
const js = read("js/installed-app-dock.js");
const STOP = "The bottom bar is the owner's design (AGENTS.md → Hard rules → 16). Read docs/control-plane/BOTTOM-BAR-LAW.md. " +
  "If this change is a defect fixed inside the design, or the owner's own quoted words, add an entry to " +
  "data/design/bottom-bar-lock.json \"changes\" and update the file's hash there. Otherwise: stop and ask the owner.";

test("the law and its record exist and say the same thing", () => {
  const agents = read("AGENTS.md");
  assert.match(agents, /^16\. \*\*The bottom bar is the owner's design\. Fix inside it; never redesign it\.\*\*/m);
  for (const phrase of ["one row, 46 px", "exactly one Play/Pause in the bar, never two", "never grows taller", "stop and ask"])
    assert.ok(agents.includes(phrase), `AGENTS.md rule 16 keeps "${phrase}"`);
  const record = read("docs/control-plane/BOTTOM-BAR-LAW.md").replace(/\s+/g, " ");
  for (const words of ["i liked that design a lot", "we need that to be a forever thing. like the 10 commandments."])
    assert.ok(record.includes(words), "the record keeps the owner's words");
  assert.match(read("CLAUDE.md"), /`AGENTS\.md` → Hard rules → 16/);
});

test("the bar's files change only with an entry in the lock", () => {
  assert.deepEqual(Object.keys(lock.files).sort(), ["css/installed-app-dock.css", "js/installed-app-dock.js"]);
  for (const [file, want] of Object.entries(lock.files)) {
    const got = createHash("sha256").update(readFileSync(join(ROOT, file))).digest("hex");
    assert.equal(got, want, `${file} changed. ${STOP}`);
  }
  assert.ok(lock.changes.length >= 1);
  for (const c of lock.changes) {
    assert.match(c.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(["owner", "defect fixed inside the design"].includes(c.authority), `a change is the owner's words or a defect fixed inside the design, not "${c.authority}"`);
    assert.ok(c.words && c.words.length > 10 && c.what && c.what.length > 10, "each change says whose words or which defect, and what changed");
  }
});

test("46 px, 44 px targets", () => {
  assert.match(css, /html\.mcc-installed-app \{ --appbar-h:46px; \}/, "the bar is 46 px. " + STOP);
  assert.match(css, /button\[data-app-player\] \{\s*min-width:44px;min-height:44px;width:44px;height:44px;/, "44 px targets. " + STOP);
});

test("the bar never grows taller, except the one exception the record lists as owed", () => {
  /* every rule that lets the bar's height follow its content, or sets it to anything but the 46 px variable */
  const growth = [...css.matchAll(/([^{}]*\.appbar[^{}]*)\{([^{}]*)\}/g)]
    .filter(([, sel, body]) => /(^|;|\s)height:auto/.test(body) || /grid-template-rows:/.test(body))
    .map(([, sel]) => sel.trim().split(/\s*,\s*/).filter((s) => /\.appbar(\.|\s|$)/.test(s)).join(", "));
  assert.deepEqual(growth, lock.allowed_growth, "no rule may make the bar taller. " + STOP);
  const record = read("docs/control-plane/BOTTOM-BAR-LAW.md");
  if (lock.allowed_growth.length) assert.match(record, /\*\*The bar grows a second row\*\*/, "the exception is listed as owed in the record");
  else assert.doesNotMatch(record, /\*\*The bar grows a second row\*\*/, "the record no longer lists an exception that is gone");
});

test("the set of controls: Previous, the song, one Play/Pause, Next", () => {
  const made = [...js.matchAll(/button\("([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(made, ["previous", "play", "next"], "the dock makes these controls, once each. " + STOP);
  assert.equal((js.match(/info\.dataset\.appPlayer = "open"/g) || []).length, 1, "one song line that opens the player");
  assert.match(js, /left\.appendChild\(button\("previous"/, "Previous is on the left");
  assert.match(js, /right\.appendChild\(button\("next"/, "Next is on the right");
});
