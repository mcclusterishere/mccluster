/* THE PUBLIC BRAND IS EQUITY UPRISE (owner, 2026-10-28).
   These pages once printed the legacy name where a visitor reads it:
   a page header, a shareable receipt card, a campaign share image and
   a prototype header. The legacy door humanuprise.com and the old
   name kept as an alternateName in structured data are not visible
   copy and stay. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = ["help.html", "receipt.html", "js/action.js", "action-network-discovery.html"];

test("visible copy uses Equity Uprise, not the legacy name", () => {
  for (const f of files) {
    const src = readFileSync(new URL("../../" + f, import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "").replace(/<!--[\s\S]*?-->/g, "");
    assert.doesNotMatch(src, /HUMAN UPRISE/i, f + " prints the legacy name");
    assert.match(src, /EQUITY UPRISE/, f + " names Equity Uprise");
  }
});

test("pay.html claims a payment only once its record answers", () => {
  const pay = readFileSync(new URL("../../pay.html", import.meta.url), "utf8");
  assert.doesNotMatch(pay, /Stripe has your payment/);
  assert.match(pay, /<p id="pwDoneLead">Thank you\. Checking your payment…<\/p>/);
  const recorded = pay.indexOf('lead.textContent = "Payment received.');
  assert.ok(recorded > pay.indexOf("if (!j || !j.recorded)"), "the received line follows the recorded check");
});

test("onboarding does not link to the retired runway checkout", () => {
  const ob = readFileSync(new URL("../../js/onboard.js", import.meta.url), "utf8");
  assert.doesNotMatch(ob, /pay\.html\?offer=runway/);
});
