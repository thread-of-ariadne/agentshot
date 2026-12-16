// Exercise the scene's actual TypeScript timeline on the Node 20 baseline without a browser.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: [path.resolve(import.meta.dirname, '../src/lib/timeline.ts')],
  bundle: true, format: 'esm', write: false,
});
const { smoothPointerAt, pointerAt } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const view = { x: 0, y: 0, w: 1000, h: 600 };
const cut = { from: 0, to: 5 };
const sample = (t, x, y, down = false) => ({ t, x, y, down });
const at = (cap, t, part = cut) => smoothPointerAt(cap, t, part, view);
const xy = ({ x, y }) => [x, y];

test('a one-frame jump becomes a short continuous arc, stationary before the press', () => {
  const cap = {
    clicks: [{ t: 2, x: 800, y: 300 }],
    pointer: [sample(0, 200, 300), sample(1.97, 200, 300), sample(2, 800, 300, true), sample(2.02, 800, 300)],
  };
  const frames = Array.from({ length: 61 }, (_, i) => at(cap, 1 + i / 60));
  assert.deepEqual(xy(frames[15]), [200, 300]);
  assert.ok(frames[40].y < 300);
  for (let i = 1; i < frames.length; i++) {
    const dx = frames[i].x - frames[i - 1].x;
    assert.ok(dx >= 0 && dx < 35);
  }
  assert.deepEqual(xy(frames[59]), [800, 300]);
  assert.deepEqual(xy(at(cap, 2)), [800, 300]);
  assert.deepEqual(at(cap, 1.625), at(cap, 1.25, { ...cut, speed: 2 }));
  assert.deepEqual(xy(pointerAt(cap, 1.95)), [200, 300]);
});

test('a drag follows its recorded path and the next approach starts from the release', () => {
  const cap = {
    clicks: [{ t: 1, x: 10, y: 50 }, { t: 3, x: 350, y: 60 }],
    pointer: [
      sample(0, 300, 10), sample(1, 10, 50), sample(1, 10, 50, true), sample(1.5, 400, 400, true),
      sample(2, 810, 160), sample(3, 350, 60, true), sample(3.03, 350, 60),
    ],
  };
  for (const t of [1.01, 1.32, 1.5, 1.9]) assert.deepEqual(at(cap, t), pointerAt(cap, t));
  assert.deepEqual(xy(at(cap, 2.2)), [810, 160]);
  assert.deepEqual(xy(at(cap, 2.9, { from: 1, to: 2.9 })), [810, 160]);
  assert.deepEqual(xy(at(cap, 3)), [350, 60]);
});

test('an off-screen pointer enters the crop, rapid clicks work even without a mouse log', () => {
  const clicks = [{ t: 2, x: 700, y: 1 }, { t: 2.14, x: 980, y: 1 }];
  const cap = { clicks, pointer: [sample(0, -3000, 1)] };
  assert.ok(at(cap, 1.7).x > 0);
  const sparse = { clicks, pointer: [] };
  assert.deepEqual(xy(at(sparse, 2)), [700, 1]);
  assert.deepEqual(xy(at(sparse, 2.03, { from: 2.03, to: 4 })), [700, 1]);
  assert.ok(at(sparse, 2.07).y >= 0);
  assert.deepEqual(xy(at(sparse, 2.14)), [980, 1]);
  assert.deepEqual(xy(at(sparse, 5)), [980, 1]);
});

test('without clicks the original pointer path, including an empty one, is kept', () => {
  const cap = { clicks: [], pointer: [sample(0, 10, 0), sample(1, 50, 10)] };
  assert.deepEqual(at(cap, 0.6), pointerAt(cap, 0.6));
  assert.equal(at({ clicks: [], pointer: [] }, 0.6), null);
});
