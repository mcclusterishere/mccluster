import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/* js/shell-boot.js, before first paint: inside the McCluster iPhone app's web view (user agent "McClusterApp/<n>") the
   site's own bottom bars are hidden, because the app's tab bar is the navigation. Anywhere else nothing changes. */
const SOURCE = readFileSync(new URL('../../js/shell-boot.js', import.meta.url), 'utf8');
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1';
const APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 McClusterApp/1';

function boot(userAgent, { framed = false } = {}) {
  const classes = new Set();
  const styles = [];
  const documentElement = {
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); return !!on; },
      contains: (c) => classes.has(c)
    },
    hasAttribute: () => false
  };
  const document = {
    documentElement,
    head: { appendChild: (n) => styles.push(n.textContent) },
    createElement: () => ({ textContent: '' })
  };
  const window = {
    navigator: { userAgent, standalone: false },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    location: { pathname: '/index.html', search: '' }
  };
  window.parent = framed ? {} : window;
  window.window = window;
  vm.runInNewContext(SOURCE, { window, document, location: window.location, setTimeout: () => 0, clearTimeout() {}, URLSearchParams, Object, String, JSON });
  return { classes, styles };
}

test('the app web view hides the site bottom bars before first paint', () => {
  const { classes, styles } = boot(APP);
  assert.ok(classes.has('mcc-native-app'));
  const css = styles.find((s) => s.includes('mcc-native-app'));
  assert.ok(css, 'a style for the app is added');
  for (const selector of ['html.mcc-native-app .appbar', 'html.mcc-native-app nav.bottom[aria-label="Primary navigation"]', 'html.mcc-native-app .mcc-carry-note']) assert.ok(css.includes(selector), selector);
  assert.match(css, /display:none!important/);
});

test('Safari and other browsers keep the site bars', () => {
  for (const ua of [SAFARI, '', 'McClusterApp', 'xMcClusterApp/1']) {
    const { classes, styles } = boot(ua);
    assert.ok(!classes.has('mcc-native-app'), ua);
    assert.ok(!styles.some((s) => s.includes('mcc-native-app')), ua);
  }
});

test('only the top document is changed, never a frame inside the page', () => {
  const { classes } = boot(APP, { framed: true });
  assert.ok(!classes.has('mcc-native-app'));
});
