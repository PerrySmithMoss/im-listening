import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";

import readinessModule from "../dist/src/readiness.js";

const { watchReadiness } = readinessModule;

test("readiness reads reuse the scheduled sample through an outage and recovery", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"] });
  const database = t.mock.fn(async () => {});
  let redisAvailable = true;
  const redis = t.mock.fn(async () => {
    if (!redisAvailable) throw new Error("unavailable");
  });
  const readiness = watchReadiness([database, redis]);
  assert.equal(readiness.isReady(), false);
  await setImmediate();

  for (let request = 0; request < 100; request++) {
    assert.equal(readiness.isReady(), true);
  }
  assert.equal(database.mock.callCount(), 1);
  assert.equal(redis.mock.callCount(), 1);

  redisAvailable = false;
  t.mock.timers.tick(5_000);
  await setImmediate();
  assert.equal(readiness.isReady(), false);

  redisAvailable = true;
  t.mock.timers.tick(5_000);
  await setImmediate();
  assert.equal(readiness.isReady(), true);
  assert.equal(database.mock.callCount(), 3);
  readiness.stop();
  t.mock.timers.tick(5_000);
  assert.equal(readiness.isReady(), false);
  assert.equal(database.mock.callCount(), 3);
});

test("expired readiness fails closed while a sample is outstanding", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"] });
  const blocked = Promise.withResolvers();
  const database = t.mock.fn(async () => {});
  const readiness = watchReadiness([database]);
  await setImmediate();
  assert.equal(readiness.isReady(), true);
  database.mock.mockImplementation(() => blocked.promise);

  t.mock.timers.tick(15_000);
  assert.equal(readiness.isReady(), false);
  assert.equal(database.mock.callCount(), 2);
  blocked.resolve();
  await setImmediate();
  assert.equal(readiness.isReady(), true);
  readiness.stop();
});
