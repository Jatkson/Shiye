import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cropRect,
  detectMargins,
  fitContain,
  fitCroppedPage,
  nextLoc,
  percentOf,
  prevLoc,
  spreadFor,
  useDouble,
} from "../src/reader/layout.ts";
import { clampZoom, scaleAroundFocal } from "../src/reader/zoom.ts";

test("cropRect and fitContain", () => {
  assert.deepEqual(cropRect({ w: 1000, h: 2000 }, { top: 0.1, bottom: 0.1, left: 0.2, right: 0 }), {
    x: 200,
    y: 200,
    w: 800,
    h: 1600,
  });
  assert.deepEqual(fitContain({ w: 100, h: 200 }, { w: 400, h: 400 }), { w: 200, h: 400 });
  assert.deepEqual(fitContain({ w: 0, h: 200 }, { w: 400, h: 400 }), { w: 0, h: 0 });
});

test("near aspect ratio fills without stretching", () => {
  assert.deepEqual(fitCroppedPage({ w: 600, h: 1000 }, { w: 300, h: 500 }), {
    source: { x: 0, y: 0, w: 600, h: 1000 },
    display: { w: 300, h: 500 },
    filled: true,
  });
  const slightCrop = fitCroppedPage({ w: 495, h: 1000 }, { w: 500, h: 1000 });
  assert.equal(slightCrop.filled, false);
  assert.deepEqual(slightCrop.display, { w: 495, h: 1000 });
  assert.deepEqual(fitCroppedPage({ w: 400, h: 1000 }, { w: 500, h: 1000 }), {
    source: { x: 0, y: 0, w: 400, h: 1000 },
    display: { w: 400, h: 1000 },
    filled: false,
  });
  const near = fitCroppedPage({ w: 455, h: 1000 }, { w: 500, h: 1000 });
  assert.equal(near.filled, false);
  assert.deepEqual(near.display, { w: 455, h: 1000 });
});

test("display mode", () => {
  assert.equal(useDouble("auto", { w: 1200, h: 800 }), true);
  assert.equal(useDouble("auto", { w: 400, h: 800 }), false);
  assert.equal(useDouble("single", { w: 1200, h: 800 }), false);
  assert.equal(useDouble("double", { w: 400, h: 800 }), true);
});

test("spreads with cover alone", () => {
  assert.deepEqual(spreadFor({ chapter: 0, page: 0 }, 5, true, true), { left: null, right: { chapter: 0, page: 0 } });
  assert.deepEqual(spreadFor({ chapter: 0, page: 2 }, 5, true, true), {
    left: { chapter: 0, page: 1 },
    right: { chapter: 0, page: 2 },
  });
  assert.deepEqual(spreadFor({ chapter: 0, page: 4 }, 5, true, true), {
    left: { chapter: 0, page: 3 },
    right: { chapter: 0, page: 4 },
  });
  assert.deepEqual(spreadFor({ chapter: 0, page: 4 }, 5, true, false), { left: { chapter: 0, page: 4 }, right: null });
  assert.deepEqual(spreadFor({ chapter: 0, page: 9 }, 5, false, true), { left: { chapter: 0, page: 4 }, right: null });
});

test("navigation across chapters", () => {
  const pages = (c: number) => [3, 2][c];
  const s = spreadFor({ chapter: 0, page: 2 }, 3, false, false);
  assert.deepEqual(nextLoc(s, pages, 2), { chapter: 1, page: 0 });
  const end = spreadFor({ chapter: 1, page: 1 }, 2, false, false);
  assert.equal(nextLoc(end, pages, 2), null);
  assert.deepEqual(prevLoc(spreadFor({ chapter: 1, page: 0 }, 2, false, false)), { chapter: 0, page: -1 });
  assert.equal(prevLoc(spreadFor({ chapter: 0, page: 0 }, 3, false, false)), null);
});

test("percent", () => {
  assert.equal(percentOf({ chapter: 0, page: 9 }, 10, 1, true), 1);
  assert.equal(percentOf({ chapter: 1, page: 0 }, 2, 4, false), (1 + 0.5) / 4);
});

test("detectMargins finds content box", () => {
  const w = 100;
  const h = 100;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 20; y < 80; y++) {
    for (let x = 10; x < 70; x++) {
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
  }
  const m = detectMargins(data, w, h);
  assert.ok(Math.abs(m.top - 0.185) < 0.011, `top ${m.top}`);
  assert.ok(Math.abs(m.left - 0.085) < 0.011, `left ${m.left}`);
  assert.ok(Math.abs(m.right - 0.285) < 0.011, `right ${m.right}`);
  assert.ok(Math.abs(m.bottom - 0.185) < 0.011, `bottom ${m.bottom}`);
  const blank = detectMargins(new Uint8ClampedArray(w * h * 4).fill(255), w, h);
  assert.deepEqual(blank, { top: 0, bottom: 0, left: 0, right: 0 });
});

test("zoom clamps scale and preserves the focal point", () => {
  const viewport = { w: 400, h: 800 };
  assert.equal(clampZoom(0.2), 1);
  assert.equal(clampZoom(9), 4);
  assert.deepEqual(scaleAroundFocal({ scale: 1, x: 0, y: 0 }, 2, { x: 200, y: 400 }, viewport), {
    scale: 2,
    x: 0,
    y: 0,
  });
  const corner = scaleAroundFocal({ scale: 1, x: 0, y: 0 }, 2, { x: 400, y: 800 }, viewport);
  assert.equal(corner.x, -200);
  assert.equal(corner.y, -400);
});
