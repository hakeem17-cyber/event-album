import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPages } from "./layout.ts";

const item = (ratio: number) => ({ ratio });

test("rows fill to about the target width", () => {
  const pages = buildPages([1.5, 0.5625, 0.75, 0.75, 0.75, 1.78, 1.5].map(item), 2, 3.4);
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].map((r) => r.items.length), [4, 3]);
});

test("a short last row gets filler so tiles do not stretch", () => {
  const pages = buildPages([0.75].map(item), 2, 3.4);
  assert.equal(pages[0][0].items.length, 1);
  assert.ok(pages[0][0].filler > 2.5);
});

test("many items page two rows at a time, keeping order", () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ ratio: i % 2 ? 0.75 : 1.5, n: i }));
  const pages = buildPages(items, 2, 3.4);
  assert.ok(pages.length >= 3);
  assert.deepEqual(pages.flat().flatMap((r) => r.items.map((x) => x.n)), items.map((x) => x.n));
});

test("extreme ratios are clamped", () => {
  const pages = buildPages([10, 0.1].map(item), 2, 3.4);
  assert.equal(pages[0][0].items.length, 2);
});
