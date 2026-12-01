import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const publicOrigin = process.env.MAINTENANCE_PUBLIC_ORIGIN ?? "https://im-listening.vercel.app";
const deploymentPattern = process.env.MAINTENANCE_DEPLOYMENT_PATTERN ??
  String.raw`^https://im-listening-w9af-[a-z0-9]+-perrysmithmoss-projects\.vercel\.app$`;
const apiOrigin = "https://im-listening-api.perrysmithmoss.com";

async function fetchPage(origin, path, request) {
  const response = await request(new URL(path, origin), {
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  assert.equal(response.status, 200, path + " did not return HTTP 200");
  return response;
}

export async function checkLogin(origin, revision, deploymentHost, request = fetch) {
  const response = await fetchPage(origin, "/login", request);
  assert.equal(response.headers.get("x-app-revision"), revision, "Web page serves a different revision");
  assert.equal(response.headers.get("x-app-deployment"), deploymentHost, "Web page serves a different deployment");
  const title = /<title\b[^>]*>([^<]*)<\/title>/i.exec(await response.text())?.[1];
  assert.match(title ?? "", /^Log in \| I(?:&#x27;|&#39;|&apos;|\x27)m Listening$/, "Login page title missing");
}

export async function checkAPI(origin, revision, request = fetch) {
  const response = await fetchPage(origin, "/healthz", request);
  assert.equal(response.headers.get("x-app-revision"), revision, "API serves a different revision");
  assert.equal((await response.json()).status, "ok", "API health check failed");
}

export async function verifyDeployment(deploymentUrl, revision, request = fetch) {
  assert.match(deploymentUrl ?? "", new RegExp(`^(?:${deploymentPattern})$`), "Unexpected deployment URL");
  assert.match(revision ?? "", /^[a-f0-9]{40}$/, "Expected a full Git commit SHA");
  const deployment = new URL(deploymentUrl);
  assert.equal(deployment.origin, deploymentUrl, "Expected an immutable HTTPS origin");
  assert.equal(deployment.protocol, "https:");
  await checkLogin(deploymentUrl, revision, deployment.hostname, request);
  await checkAPI(apiOrigin, revision, request);
  await checkLogin(publicOrigin, revision, deployment.hostname, request);
  return { result: "passed", revision, deploymentUrl, origin: publicOrigin };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyDeployment(process.argv[2], process.argv[3]).then(
    (result) => console.log(JSON.stringify(result)),
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
}
