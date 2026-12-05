// Each Live Studio tab renderer must stand on its own. A variable declared inside one
// renderer and used in another throws a ReferenceError at click time, and the tab never
// opens (the Restream tab did exactly that when the streaming-off banner was added).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = readFileSync(fileURLToPath(new URL('../../js/control-room/live-studio.js', import.meta.url)), 'utf8');

function body(name) {
  const at = src.indexOf(`function ${name}(`);
  assert.ok(at >= 0, `${name} is defined`);
  let depth = 0, i = src.indexOf('{', at);
  const start = i;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}

const renderers = ['renderStudioTab', 'renderRestreamTab', 'renderRoomsTab'];

test('no tab renderer uses a variable that only another renderer declares', () => {
  // A renderer's own names: its var declarations and the parameters of its callbacks.
  const declared = b => [...b.matchAll(/\bvar\s+([A-Za-z_$][\w$]*)/g)].map(m => m[1])
    .concat([...b.matchAll(/function\s*[\w$]*\s*\(([^)]*)\)/g)].flatMap(m => m[1].split(',').map(s => s.trim()).filter(Boolean)));
  const locals = Object.fromEntries(renderers.map(n => [n, declared(body(n))]));
  for (const owner of renderers) {
    for (const name of locals[owner]) {
      for (const other of renderers) {
        if (other === owner || locals[other].includes(name)) continue;
        // Code only: string contents (HTML, class names) and property names are not variables.
        const code = body(other).replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''");
        assert.doesNotMatch(code, new RegExp(`(?<![.\\w$])${name.replace('$', '\\$')}\\b`),
          `${other} uses "${name}", which only ${owner} declares`);
      }
    }
  }
});

test('the streaming-off warning is shared by the Studio and Restream tabs', () => {
  assert.match(src, /function streamOffWarning\(\)/);
  assert.match(body('renderRestreamTab'), /streamOffWarning\(\)/);
  assert.match(body('renderStudioTab'), /streamOffWarning\(\)/);
});
