/* Equity Uprise HQ stations: one station ID and one app route from both entrances.
   The 3D hook (js/eu-screens/enter.mjs) and the scroll view (js/hq/hq-scroll.mjs) must land on the same
   /hq/station.html?id=<station>; the station page and its scripts must keep the phone-first rules. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStationUrl, openStationRoute, createScreenHooks, STATION_ROUTE } from "../../js/eu-screens/enter.mjs";
import { parseEnterUrl } from "../../js/eu-screens/contract.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f) => readFileSync(join(ROOT, f), "utf8");
const MAP = JSON.parse(read("docs/design/equity-uprise-building/production/hq-module-training-map-v1.json"));
const REGISTRY = JSON.parse(read("screens/data/screen-registry-v1.json"));

test("every wired station's route is the station page with its own id, and its screen exists", () => {
  const screens = new Set(REGISTRY.screens.map((s) => s.screen_id));
  for (const s of MAP.stations.filter((x) => x.wiring.state === "wired")) {
    assert.match(s.wiring.route, STATION_ROUTE);
    assert.equal(new URLSearchParams(s.wiring.route.split("?")[1]).get("id"), s.id);
    /* the brand desk and the gear locker have no 3D screen; they open from the scroll view and Creator Studio */
    if (s.screen === null && ["f4-brand-desk", "f4-gear-locker"].includes(s.id)) continue;
    assert.ok(screens.has(s.screen), `${s.id}: ${s.screen} is in the screen registry`);
  }
});

test("buildStationUrl refuses anything but a station route", () => {
  assert.throws(() => buildStationUrl("/screens/studio.html?screen=SCR-F4-RECORDING-MONITOR-01", null, "/"));
  assert.throws(() => buildStationUrl("https://evil.example/hq/station.html?id=f4-recording-room", null, "/"));
  assert.throws(() => buildStationUrl("/hq/station.html?id=f4-recording-room&token=x", null, "/"));
  assert.equal(buildStationUrl("/hq/station.html?id=f4-recording-room", null, "/"), "/hq/station.html?id=f4-recording-room");
  assert.equal(buildStationUrl("/hq/station.html?id=f4-recording-room", null, "/preview/"), "/preview/hq/station.html?id=f4-recording-room");
});

test("the 3D hook opens the same route the scroll view links to, with a return point", () => {
  const booth = MAP.stations.find((s) => s.id === "f4-recording-room");
  const screen = REGISTRY.screens.find((s) => s.screen_id === booth.screen);
  const loc = { href: "https://site.test/screens/building.html", pathname: "/screens/building.html", search: "" };
  const out = openStationRoute(booth.wiring.route, { screen, mode: "WORKPLACE", src: "demo", navigate: false, base: "/", loc });
  const u = new URL(out.url, "https://site.test");
  assert.equal(u.pathname, "/hq/station.html");
  assert.equal(u.searchParams.get("id"), "f4-recording-room");
  const enter = parseEnterUrl(u.search);
  assert.equal(enter.returnPoint.href, "/screens/building.html");
  assert.equal(enter.returnPoint.screen, "SCR-F4-RECORDING-MONITOR-01");
  assert.equal(enter.returnPoint.floor, "F4");
  /* the scroll view's card turns "/hq/station.html?id=…" into "./station.html?id=…" from /hq/index.html */
  assert.equal(new URL("." + booth.wiring.route.slice(3), "https://site.test/hq/index.html").pathname + "?" + new URL("." + booth.wiring.route.slice(3), "https://site.test/hq/index.html").searchParams, `/hq/station.html?id=f4-recording-room`);
});

test("createScreenHooks routes a station-bound screen to its station and leaves others alone", () => {
  class V { constructor() { this.x = 0; this.y = 0; this.z = 0; } set() { return this; } copy() { return this; } add() { return this; } }
  const THREE = { Raycaster: class { setFromCamera() {} intersectObjects() { return []; } }, Vector2: class { set() {} }, Vector3: V };
  const camera = { position: { x: 1, y: 2, z: 3 }, getWorldDirection: () => new V() };
  const controls = { target: { x: 0, y: 0, z: 0 } };
  const stationRoutes = new Map([["SCR-F4-RECORDING-MONITOR-01", { id: "f4-recording-room", route: "/hq/station.html?id=f4-recording-room" }]]);
  const hooks = createScreenHooks({ THREE, camera, controls, registry: REGISTRY, stationRoutes, src: "demo" });
  const station = hooks.open("SCR-F4-RECORDING-MONITOR-01", { navigate: false, base: "/", loc: { href: "https://s.test/screens/building.html", pathname: "/screens/building.html", search: "" } });
  assert.match(station.url, /\/hq\/station\.html\?id=f4-recording-room&return=/);
  const other = REGISTRY.screens.find((s) => s.screen_id !== "SCR-F4-RECORDING-MONITOR-01" && s.floor === "F4");
  const plain = hooks.open(other.screen_id, { navigate: false, loc: { href: "https://s.test/screens/building.html", pathname: "/screens/building.html", search: "" } });
  assert.match(plain.url, /\/screens\/[a-z-]+\.html\?screen=/);
});

test("HQ pages keep the phone-first rules and never carry a token in a URL", () => {
  const css = read("css/hq.css");
  assert.ok(!/@media[^{]*max-width/.test(css), "min-width queries only");
  assert.ok(!/(?<!minmax\(0,\s*)\b1fr\b(?!\s*\))/.test(css.replace(/minmax\(0,\s*1fr\)/g, "")), "minmax(0,1fr), never a bare 1fr");
  assert.match(css, /font-size:\s*max\(16px/);
  for (const page of ["hq/index.html", "hq/station.html"]) {
    const html = read(page);
    assert.match(html, /width=device-width, initial-scale=1/);
    assert.ok(!/user-scalable=no|maximum-scale=1/.test(html), page);
  }
  for (const page of ["hq/index.html", "hq/station.html"]) {
    assert.ok(!/<main[^>]*aria-live/.test(read(page)), `${page}: status lines announce, not the whole page`);
  }
  assert.match(read("js/hq/hq-station.mjs"), /data-rec-status role="status" aria-live="polite"/, "the recorder announces its state");
  for (const js of ["js/hq/hq-api.mjs", "js/hq/hq-station.mjs", "js/hq/hq-scroll.mjs", "js/hq/hq-owner.mjs", "js/hq/hq-lab.mjs", "js/hq/hq-front.mjs", "js/hq/hq-owner-pilots.mjs", "js/hq/hq-facilitate.mjs"]) {
    const src = read(js);
    assert.ok(!/[?&](access_token|token)=/.test(src.replace(/x-upsert/g, "")), `${js} puts no token in a URL`);
    assert.ok(!/localStorage\.setItem/.test(src), `${js} keeps no private state in the browser`);
  }
});

test("every station and floor picture is a committed HQ Interior v2 render listed in the manifest", () => {
  const manifest = JSON.parse(read("hq/interiors/manifest.json")).images;
  const used = new Set();
  for (const f of MAP.floors) if (f.interior) used.add(f.interior.image);
  for (const s of MAP.stations) if (s.interior && s.interior.image) used.add(s.interior.image);
  for (const name of used) {
    assert.ok(manifest[name], `${name} is in the manifest`);
    assert.equal(manifest[name].file, `hq/interiors/${name}.webp`);
    assert.ok(readFileSync(join(ROOT, manifest[name].file)).length > 1000, `${name} exists`);
    assert.match(manifest[name].source, /^docs\/design\/equity-uprise-building\/production\/hq-interior-v2\/renders\//);
  }
  assert.deepEqual(Object.keys(manifest).sort(), [...used].sort(), "no unused pictures are shipped");
  assert.match(read("js/hq/hq-api.mjs"), /\/\^\[A-Z0-9_\]\{3,40\}\$\//, "picture names are allow-listed before they reach a URL");
});

test("the free lab and the pilot path keep the HQ rules: one route, approved renders, no 3D bypass, secrets in fragments", () => {
  const LAB = JSON.parse(read("docs/design/equity-uprise-building/production/hq-free-lab-v1.json"));
  const manifest = JSON.parse(read("hq/interiors/manifest.json")).images;
  assert.equal(LAB.synthetic, true);
  for (const lab of LAB.labs) {
    for (const f of Object.values(lab.floors)) assert.ok(manifest[f.picture], `${lab.lab_id}: ${f.picture} is a committed HQ Interior v2 render`);
    for (const f of Object.values(lab.floors)) assert.ok(MAP.stations.some((s) => s.id === f.station), `${f.station} is a station in the map`);
    assert.equal(lab.diagnoses.filter((d) => d.correct).length, 1);
    assert.equal(lab.fixes.filter((x) => x.correct).length, 1);
    assert.match(lab.machine.maker, /Fictional/);
  }
  const index = read("hq/index.html");
  assert.match(index, /data-lab-cta>Can you diagnose this machine\?</);
  assert.match(index, /Book a cohort pilot/);
  assert.ok(index.includes("./interiors/F01_ENTRY.webp") && index.includes("./interiors/F06_HALO_CLOSE.webp"), "the tour uses the approved arrival and Halo renders");
  assert.ok(!/screens\/building\.html/.test(index), "the tour does not open the owner-only 3D viewer");
  assert.match(read("js/hq/hq-station.mjs"), /params\.get\("lab"\)/, "the lab opens on the one station route");
  assert.match(read("js/hq/hq-lab.mjs"), /location\.hash/, "a share secret is read from the fragment");
  assert.match(read("js/hq/hq-front.mjs"), /location\.hash/, "a quote secret is read from the fragment");
  assert.ok(!/sessionStorage\.setItem\("(?!hq-tour-visit)/.test(read("js/hq/hq-front.mjs")), "only the random tour visit id is kept, per tab");
  const api = read("js/hq/hq-api.mjs");
  assert.match(api, /LOOPBACK &&/, "only a loopback page may point at a staging API");
});
