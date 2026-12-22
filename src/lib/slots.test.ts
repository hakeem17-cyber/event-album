import { test } from "node:test";
import assert from "node:assert/strict";
import { slotsAfterHours, slotsReleased, nextRelease, nextReleaseFrom, releaseSchedule } from "./slots.ts";

const start = new Date("2026-12-18T19:00:00+08:00");
const at = (h: number, m = 0) => new Date(start.getTime() + (h * 60 + m) * 60000);

test("3-hour event releases 10 an hour", () => {
  assert.deepEqual([1, 2, 3].map((h) => slotsAfterHours(30, 3, h)), [10, 20, 30]);
});

test("6-hour event releases 5 an hour", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((h) => slotsAfterHours(30, 6, h)), [5, 10, 15, 20, 25, 30]);
});

test("4-hour event rounds down, then opens all in the last hour", () => {
  assert.deepEqual([1, 2, 3, 4].map((h) => slotsAfterHours(30, 4, h)), [7, 15, 22, 30]);
});

test("nothing is open before the start", () => {
  const c = { wishLimit: 30, durationHours: 3, startsAt: start };
  assert.equal(slotsReleased(c, at(0, -1)), 0);
  assert.deepEqual(nextRelease(c, at(0, -1)), { at: start, slots: 10 });
});

test("released slots and next release during the event", () => {
  const c = { wishLimit: 30, durationHours: 3, startsAt: start };
  assert.equal(slotsReleased(c, at(0)), 10);
  assert.equal(slotsReleased(c, at(1, 40)), 20);
  assert.deepEqual(nextRelease(c, at(1, 40)), { at: at(2), slots: 10 });
  assert.equal(slotsReleased(c, at(2, 5)), 30);
  assert.equal(nextRelease(c, at(2, 5)), null);
  assert.equal(slotsReleased(c, at(9)), 30);
});

test("schedule lists every hour", () => {
  const rows = releaseSchedule({ wishLimit: 30, durationHours: 4, startsAt: start });
  assert.deepEqual(rows.map((r) => r.batch), [7, 8, 7, 8]);
  assert.equal(rows[3].total, 30);
});

test("next release accounts for a batch the host opened early", () => {
  const c = { wishLimit: 30, durationHours: 3, startsAt: start };
  // On schedule: same answer as nextRelease.
  assert.deepEqual(nextReleaseFrom(c, at(0, 20), 10), { at: at(1), slots: 10 });
  // The second batch was opened early, so 1:00 adds nothing and the next is 2:00.
  assert.deepEqual(nextReleaseFrom(c, at(0, 20), 20), { at: at(2), slots: 10 });
  // Everything is open already.
  assert.equal(nextReleaseFrom(c, at(0, 20), 30), null);
});
