import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { setImmediate, setTimeout as delay } from "node:timers/promises";
import test from "node:test";

import readinessModule from "../dist/src/readiness.js";
import redisModule from "../dist/src/redis.js";

const { watchReadiness } = readinessModule;
const { createRedisClient } = redisModule;

test("readiness reads reuse the scheduled sample through an outage and recovery", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"] });
  const initialQuery = Promise.withResolvers();
  const database = t.mock.fn(() => initialQuery.promise);
  let redisAvailable = true;
  const redis = t.mock.fn(async () => {
    if (!redisAvailable) throw new Error("unavailable");
  });
  const readiness = watchReadiness([database, redis]);
  assert.equal(readiness.isReady(), false);
  const initialFinished = t.mock.fn();
  void readiness.initialSample.then(initialFinished);
  await setImmediate();
  assert.equal(initialFinished.mock.callCount(), 0);
  initialQuery.resolve();
  await readiness.initialSample;
  assert.equal(initialFinished.mock.callCount(), 1);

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
  await readiness.initialSample;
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

test("readiness recovers when Redis reconnects after a missed reply", { timeout: 25_000 }, async (t) => {
  let respond = false;
  let redis;
  let readiness;
  const fixture = createServer((socket) => {
    socket.on("data", () => {
      if (respond) socket.write("+PONG\r\n");
    });
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  t.after(async () => {
    readiness?.stop();
    if (redis?.isOpen) redis.destroy();
    await new Promise((resolve) => fixture.close(resolve));
  });

  // The fixture only handles PING, so skip the client's protocol and metadata handshake.
  redis = createRedisClient(`redis://127.0.0.1:${fixture.address().port}`).duplicate({
    disableClientInfo: true,
    maintNotifications: "disabled",
    RESP: 2,
  });
  redis.on("error", () => {});
  await redis.connect();

  readiness = watchReadiness([() => redis.withAbortSignal(AbortSignal.timeout(3000)).ping()]);
  await readiness.initialSample;
  assert.equal(readiness.isReady(), false);

  respond = true;
  for (let attempt = 0; !readiness.isReady() && attempt < 80; attempt++) await delay(100);
  assert.equal(readiness.isReady(), true);
});
