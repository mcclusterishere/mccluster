import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const css = readFileSync(new URL("../../css/control-tokens.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../../control.html", import.meta.url), "utf8");
test("control tokens: one font family, 4/8px scale, loaded after the shell css", () => {
  assert.equal((css.match(/--mc-font:/g) || []).length, 1);
  for (const n of css.match(/--mc-s\d:(\d+)px/g)) assert.equal(Number(n.match(/:(\d+)/)[1]) % 4, 0, n);
  assert.ok(html.indexOf("control-tokens.css") > html.indexOf("control-room-v2.css"));
});
