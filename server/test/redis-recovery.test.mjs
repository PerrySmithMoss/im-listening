import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import "dotenv/config";
import readinessModule from "../dist/src/readiness.js";
import redisModule from "../dist/src/redis.js";

test("an established client recovers after a Redis restart outlasts five retries", { timeout: 25_000 }, async (t) => {
  const url = new URL(process.env.REDIS_URL);
  assert.equal(url.hostname, "127.0.0.1", "Use local Redis only");

  // Interrupt only this client's connection. The other suites share the Redis server.
  const upstreamPort = Number(url.port || 6379);
  let online = true;
  let downstream;
  let refused = 0;
  const proxy = createServer((socket) => {
    if (!online) {
      refused++;
      socket.destroy();
      return;
    }
    downstream = socket;
    const upstream = connect(upstreamPort, "127.0.0.1");
    socket.on("error", () => socket.destroy());
    upstream.on("error", () => upstream.destroy());
    socket.on("close", () => upstream.destroy());
    upstream.on("close", () => socket.destroy());
    socket.pipe(upstream).pipe(socket);
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  url.port = proxy.address().port;
  const redis = redisModule.createRedisClient(url.href);
  redis.on("error", () => {});
  let readiness;
  t.after(() => {
    readiness?.stop();
    if (redis.isOpen) redis.destroy();
    downstream?.destroy();
    proxy.close();
  });

  await redis.connect();
  readiness = readinessModule.watchReadiness([() => redis.ping()]);
  await readiness.initialSample;
  assert.equal(readiness.isReady(), true);

  online = false;
  downstream.destroy();
  for (let i = 0; i < 100 && (refused < 5 || readiness.isReady()); i++) await delay(100);
  assert.ok(refused >= 5);
  assert.equal(readiness.isReady(), false);
  assert.equal(redis.isOpen, true, "the client must keep trying after its startup retry budget");
  await assert.rejects(redis.ping(), /offline/);

  online = true;
  for (let i = 0; i < 100 && !readiness.isReady(); i++) await delay(100);
  assert.equal(readiness.isReady(), true);
  assert.equal(await redis.ping(), "PONG");
});

test("initial Redis connection still gives up when the server cannot start", { timeout: 15_000 }, async (t) => {
  const unavailable = createServer((socket) => socket.destroy());
  unavailable.listen(0, "127.0.0.1");
  await once(unavailable, "listening");
  const redis = redisModule.createRedisClient(`redis://127.0.0.1:${unavailable.address().port}`);
  redis.on("error", () => {});
  t.after(() => {
    if (redis.isOpen) redis.destroy();
    unavailable.close();
  });

  await assert.rejects(redis.connect());
  assert.equal(redis.isOpen, false);
});
