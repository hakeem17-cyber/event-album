import { test } from "node:test";
import assert from "node:assert/strict";
import { deviceName, frameTimes, nudityReason, retryDelay } from "./screening.ts";

const p = (values: Record<string, number>) => Object.entries(values).map(([className, probability]) => ({ className, probability }));

test("explicit pictures are held, ordinary ones pass", () => {
  assert.equal(nudityReason(p({ Neutral: 0.9, Sexy: 0.05, Porn: 0.02 })), null);
  assert.equal(nudityReason(p({ Sexy: 0.6, Neutral: 0.35 })), null);
  assert.equal(nudityReason(p({ Porn: 0.4, Hentai: 0.15 })), "Looks like nudity or porn");
  assert.equal(nudityReason(p({ Sexy: 0.9 })), "Looks revealing");
});

test("videos are sampled every two seconds to the end", () => {
  assert.deepEqual(frameTimes(1), [0.1, 0.75]);
  assert.deepEqual(frameTimes(7), [0.1, 2, 4, 6, 6.75]);
  assert.deepEqual(frameTimes(Infinity), [0.1]);
  assert.equal(frameTimes(30).length, 16);
});

test("retries back off and stop growing at a minute", () => {
  assert.equal(retryDelay(1), 5000);
  assert.equal(retryDelay(3), 20000);
  assert.equal(retryDelay(20), 60000);
});

test("devices are named plainly", () => {
  assert.equal(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile Safari/604.1"), "iPhone, Safari");
  assert.equal(deviceName("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36"), "Android, Chrome");
  assert.equal(deviceName(null), "Unknown device");
});
