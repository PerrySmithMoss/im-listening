import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { checkAPI, checkLogin } from "./production-smoke.mjs";

function start(t, cwd, args) {
  const processHandle = spawn(process.execPath, args, { cwd, stdio: "inherit" });
  const stopped = new Promise((resolve, reject) => {
    processHandle.once("error", reject);
    processHandle.once("close", resolve);
  });
  t.after(async () => {
    processHandle.kill();
    await stopped;
  });
  return stopped;
}

async function waitForRoute(url, stopped) {
  const started = await Promise.race([
    (async () => {
      for (let attempt = 0; attempt < 40; attempt++) {
        try {
          if ((await fetch(url, { signal: AbortSignal.timeout(750) })).ok) return true;
        } catch {
          // The child may still be starting.
        }
        await delay(200);
      }
      return false;
    })(),
    stopped.then(() => false),
  ]);
  assert.ok(started, "Server did not start at " + url);
}

test("the built web and API run against the fixtures and report the configured release", { timeout: 35_000 }, async (t) => {
  const apiStopped = start(t, "server", ["dist/src/index.js"]);
  const webStopped = start(t, "client", ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3100"]);
  const api = "http://127.0.0.1:5050";
  const web = "http://127.0.0.1:3100";
  await waitForRoute(api + "/healthz", apiStopped);
  await waitForRoute(web + "/login", webStopped);
  await checkAPI(api, process.env.APP_REVISION);
  await checkLogin(web, process.env.VERCEL_GIT_COMMIT_SHA, process.env.VERCEL_URL);
});
