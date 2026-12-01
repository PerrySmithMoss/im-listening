import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { verifyDeployment } from "./production-smoke.mjs";

const sha = "a".repeat(40);
const host = "im-listening-w9af-fixture-perrysmithmoss-projects.vercel.app";
const deployment = "https://" + host;
const origin = "https://im-listening.vercel.app";
const api = "https://im-listening-api.perrysmithmoss.com";

function response(url, revision = sha, deploymentHost = host) {
  const body = url.origin === api ? '{"status":"ok"}' : '<title data-next-head="">Log in | I&#x27;m Listening</title>';
  return new Response(body, { headers: {
    "x-app-revision": revision,
    "x-app-deployment": deploymentHost,
  } });
}

test("the smoke verifies the immutable web deployment, API and public alias", async () => {
  const visited = [];
  assert.deepEqual(await verifyDeployment(deployment, sha, (url, options) => {
    assert.equal(options.redirect, "manual");
    visited.push(url.href);
    return response(url);
  }), { result: "passed", revision: sha, deploymentUrl: deployment, origin });
  assert.deepEqual(visited, [deployment + "/login", api + "/healthz", origin + "/login"]);
});

test("a healthy API on an older revision and a superseded web alias both fail", async () => {
  await assert.rejects(verifyDeployment(deployment, sha, (url) =>
    response(url, url.origin === api ? "b".repeat(40) : sha)
  ), /API serves a different revision/);
  await assert.rejects(verifyDeployment(deployment, sha, (url) =>
    response(url, sha, url.origin === origin ? "other.vercel.app" : host)
  ), /Web page serves a different deployment/);
});

test("the direct smoke command rejects a malformed revision", () => {
  const script = fileURLToPath(new URL("./production-smoke.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, deployment, "bad"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /full Git commit SHA/);
});
