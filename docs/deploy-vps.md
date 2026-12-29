# Deploy the API to the VPS

The `im-listening` stack runs the API. Shared Redis is owned by `perry-infra`
and reached on the private encrypted `im_listening_redis_clients` overlay using an
application-specific ACL credential. Traefik serves `https://im-listening-api.perrysmithmoss.com`. The API
uses the shared PostgreSQL service over TLS and owns only its `im_listening`
database. Redis retains the external `im-listening_redis-data` volume under the
infrastructure stack. Complete the [shared Redis cutover](https://github.com/PerrySmithMoss/perry-infra/blob/main/redis/README.md)
before deploying this manifest against an existing installation. The base
stack supports manual song entry. Enable Spotify search with the
[optional stack override](#enable-spotify-search).

The target manifest uses separate `im_listening_ingress`,
`im_listening_database` and `im_listening_redis_clients` overlays. Complete the
administrator-reviewed [staged network isolation rollout](https://github.com/PerrySmithMoss/perry-infra/blob/main/deploy/isolation/README.md)
before deploying it against the existing installation. Only the ingress overlay
is shared with Traefik; migration jobs join only the private database overlay.

The production Redis cutover completed on 2026-11-11. The old app-owned Redis
service was removed after existing-browser-session, password authentication,
HTTP rate limiting and cross-application ACL checks passed. The original data
volume and private rollback resources are retained by infrastructure operations.

## Keep the outgoing task available during a rollout

Swarm starts the replacement first. Traefik polls Swarm every 15 seconds
and can still route to the outgoing task after it receives SIGTERM. Closing
HTTP immediately can cause a gateway error even when the new task is healthy.

The stack sets `ROUTE_DRAIN_SECONDS=20` to cover a poll plus five seconds
of margin. The outgoing task continues serving requests and sampling actual
dependency health. Apollo then drains HTTP before Redis and Prisma close.
The 40-second stop grace period leaves ten seconds for Apollo and ten for
cleanup. Revisit both settings if the proxy polling interval increases.
Outside the stack the delay defaults to zero.

An image-only deployment leaves the delay disabled on the existing service.
After the new image is healthy, schedule a separate administrator update.
Save the current spec and digest. Apply only `ROUTE_DRAIN_SECONDS=20` and
`stop_grace_period: 40s` together, preserving all other settings. The old
task lacks the delay during this first transition. Check for one healthy
replica, the unchanged digest and revision, and only those two spec changes
before running `sudo /usr/local/libexec/portfolio-release record im-listening`.
Restore the saved settings if verification fails.

To test in a disposable Swarm, probe `/healthz` through Traefik several
times per second during repeated start-first updates. Verify requests move
to the new revision without timeouts or non-200 responses and each outgoing
task exits cleanly. Include an update just after a provider poll.

## Recover from a shared service restart

During the [29 December infrastructure rollout](https://github.com/PerrySmithMoss/perry-infra/actions/runs/52545162746/job/162627366067),
the API returned 503 and then Traefik returned 404. Swarm showed a completed
task and zero of one replicas. Restarting the same digest restored service.
The original task logs were unavailable after recovery. In local tests, a
ten-second Redis outage exhausted the old retry limit and left readiness at
503 after Redis returned. Swarm stopped replacing the unhealthy task when
its SIGTERM handler exited successfully under the old on-failure policy.

The API now keeps reconnecting after its first successful Redis connection.
It rejects offline commands and keeps reporting unavailable while dependency
checks fail. Startup still has a finite Redis retry budget. Swarm replaces
exited tasks after ten seconds, including clean exits, without a retry cap.
Investigate repeated restarts even if the service eventually recovers.

The normal release updates only the image. To activate the restart policy,
schedule an administrator change outside any API release. Save the previous
policy and image digest. Apply the reviewed restart settings from
`docker-stack.yaml` while preserving the running digest, Spotify override,
networks, secrets and other service settings. Expect a task replacement.
Confirm the only service spec change is the restart policy, verify one
healthy replica and check the revision returned by `/healthz`. Then run
`sudo /usr/local/libexec/portfolio-release record im-listening` as administrator.
If verification fails, restore the previous policy and digest and verify
health before resuming releases.

For a recovery drill, use a disposable stack. Interrupt Redis for ten
seconds, restore it and confirm readiness returns to 200 without replacing
the process. Then hold a dependency down through the health check retries,
restore it and confirm Swarm returns to 1/1 without manual scaling. Check
login and existing sessions after recovery. Never interrupt shared
production dependencies to run this drill.

## Provision PostgreSQL and Swarm secrets

From the VPS administrator SSH session, run these SQL commands as the shared
PostgreSQL administrator. Use the existing `perry-infra_postgres` container and
read its administrator username from `$POSTGRES_USER_FILE` inside the container.

```sql
CREATE ROLE im_listening LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 20;
CREATE DATABASE im_listening OWNER im_listening;
REVOKE ALL ON DATABASE im_listening FROM PUBLIC;
\connect im_listening
REVOKE ALL ON SCHEMA public FROM PUBLIC;
\password im_listening
```

Use a random hex password (`openssl rand -hex 32`). Verify that the shared
PostgreSQL certificate covers `postgres` and create the external Swarm config
`im_listening_postgres_ca_v1` from the reviewed `perry-infra/postgres/tls/ca.crt`
with `docker config create im_listening_postgres_ca_v1 - < ca.crt`.

Create the following external secrets on the VPS by piping each value to
`docker secret create NAME -`. Use a shell with tracing off and keep secret
values out of command history, process arguments, files in the repo and CI.

| Swarm secret | Value | Service |
| --- | --- | --- |
| `im_listening_database_url_v1` | `postgresql://im_listening:<password>@postgres:5432/im_listening` | API |
| `im_listening_session_secret_v1` | Random hex from `openssl rand -hex 32` | API |
| `im_listening_resend_key_v1` | Resend key with sending access for `imlistening-mail.perrysmithmoss.com` | API |
| `im_listening_google_oauth_v1` | Production OAuth client secret from [Google Cloud setup](#google-cloud) | API |
| `im_listening_google_proxy_v2` | Separate 64-character hex from `openssl rand -hex 32`, also set as `GOOGLE_PROXY_SECRET` in Vercel | API |
| `im_listening_redis_url_v2` | `redis://im_listening:<password>@perry-infra_redis:6379/0` | API |

The Redis URL is provisioned by the infrastructure administrator with a separate
random password. Its named user can access only `im-listening:*` with the commands
needed by sessions, reset/Google flows and rate limiting. The API receives no
Redis administrator credential. Do not create a Redis service, expose a port,
rotate the session signing key, or delete its data volume during this move.
The stack sends from `password-reset@imlistening-mail.perrysmithmoss.com` over
TLS on port 465. The mailer displays **I'm Listening** as the sender name.

## Bootstrap the stack and restricted release account

Use a reviewed `linux/amd64` release image from the GitHub workflow's publish
summary. Allow the VPS broker to pull the GHCR package. The other portfolio
apps use publicly pullable images. An administrator can also configure a
package read credential in the broker's root-owned Docker configuration.

From the administrator SSH session, with the reviewed stack file and OAuth
credentials ready:

```sh
export API_IMAGE=ghcr.io/perrysmithmoss/im-listening-api@sha256:<digest>
export GOOGLE_CLIENT_ID='<production Google OAuth client ID>'
docker pull "$API_IMAGE"
docker stack deploy --compose-file docker-stack.yaml im-listening
docker stack services im-listening
curl --fail --silent --show-error https://im-listening-api.perrysmithmoss.com/healthz
```

Replace the placeholders before running the commands. The API container runs `prisma
migrate deploy` before listening on every release. To apply a reviewed image's
migrations separately, run it as a one-off Swarm job on the database overlay:

```sh
docker service create --name im-listening-migrate --mode replicated-job \
  --network im_listening_database \
  --secret source=im_listening_database_url_v1,target=database_url,uid=1000,mode=0400 \
  --config source=im_listening_postgres_ca_v1,target=/etc/im-listening/postgres-ca.crt \
  --env DATABASE_URL_FILE=/run/secrets/database_url \
  --env DATABASE_CA_FILE=/etc/im-listening/postgres-ca.crt \
  "$API_IMAGE" migrate
docker service logs im-listening-migrate
docker service ps im-listening-migrate
# Remove the job after its task completes successfully.
docker service rm im-listening-migrate
```

Keep migrations compatible with the preceding release during rolling updates.
An image rollback leaves applied migrations in place.

Install the `im-listening-release` account using the reviewed `perry-infra`
portfolio broker and its installer. Review the service spec before recording
policy. The account is restricted to updating `im-listening_api` to a digest
from `ghcr.io/perrysmithmoss/im-listening-api`. Follow the portfolio runbook for
reviewing an updated broker binary, installing the public key and verifying SSH
restrictions. On a host with an existing broker, back up its root-owned binary
and atomically replace it with the reviewed build that includes Im Listening
before running `sudo sh ./install.sh im-listening ./portfolio-release ./im-listening-release.pub`.
Store the matching private key as `APP_RELEASE_KEY` in the
`VPS Production` GitHub environment. Restrict the environment to `master`, and
set its variables `VPS_HOST` and `VPS_KNOWN_HOSTS` using the pinned SSH host key.
The initial workflow can publish the image before the stack and account exist.
After bootstrap, dispatch the workflow with that digest and commit SHA to
verify the restricted path. Use those same fields to redeploy a known good
release. The workflow sends no stack manifest or application secrets to the VPS.

## Configure Vercel and verify

Use Node 26.x in the Vercel project with root directory `client`. Vercel
manages patch updates within Node 26. The repo and API image use Node 26.13.0.
In the Production environment set these variables.

```dotenv
NEXT_PUBLIC_GRAPHQL_API_URL=/api/graphql
GRAPHQL_INTERNAL_URL=https://im-listening-api.perrysmithmoss.com/graphql
```

Vercel builds from `master` and waits for the required GitHub deployment check
`Vercel - im-listening-w9af: API and migrations` before promoting to the production
domains. Keep that check required under **Build and Deployment → Deployment Checks**
and keep **Auto-assign Custom Production Domains** enabled in the Production
environment so Vercel can promote when it passes.

The [API release workflow](../.github/workflows/deploy-api.yml) runs for every
`master` push, including frontend-only changes, so each Vercel build gets a
status on its own commit. It reports success only after the VPS has rolled out the
matching image and the public API is healthy. The container applies migrations
before it starts listening. A failed or cancelled release leaves the frontend
held. Fix the release or rerun its workflow to retry. An API rollback does not
publish a promotion status.

The Next.js rewrites send `/api/graphql` and
`/api/spotify/*` to the VPS. A server-side API route forwards `/api/auth/google/*`
and authenticates to the VPS using the production `GOOGLE_PROXY_SECRET`. The
VPS uses the Vercel-provided client address for Google route limits and rejects
direct Google requests. GraphQL server rendering uses the absolute URL.
The browser sees a same-origin API and can send the secure, host-only
`__Host-im-listening` cookie. Keep `CLIENT_ORIGIN` in the stack aligned with
`https://im-listening.vercel.app` so the API accepts requests from the live site
and reset emails link back to the live frontend.

Check `/healthz` on the API. On the live frontend, log in using the controlled
`imlistening.emails@gmail.com` test account, reload and confirm the session
persists. Request a password reset and confirm the message arrives and links to
the live frontend. Confirm logout clears the session. A successful GraphQL
response to the reset request alone does not verify delivery.

## Enable Spotify search

Use the client ID and secret from a [Spotify Web API app](https://developer.spotify.com/documentation/web-api/concepts/apps)
whose quota mode permits the intended use. The API uses Spotify's
[Client Credentials flow](https://developer.spotify.com/documentation/web-api/tutorials/client-credentials-flow),
so listeners sign in to I'm Listening without connecting a Spotify account.
Development Mode requires the Spotify app owner to have Premium; check the
[current quota rules](https://developer.spotify.com/documentation/web-api/concepts/quota-modes).

First release an API image containing the Spotify file support in
`server/docker-entrypoint.sh`. From the VPS administrator's Bash session with
shell tracing off, paste the two values at the prompts:

```bash
read -rp 'Spotify client ID: ' spotify_id
printf '%s' "$spotify_id" | docker config create im_listening_spotify_client_id_v1 -
unset spotify_id

read -rsp 'Spotify client secret: ' spotify_secret
printf '\n'
printf '%s' "$spotify_secret" | docker secret create im_listening_spotify_client_secret_v1 -
unset spotify_secret
```

With `API_IMAGE` set to the verified running digest and `GOOGLE_CLIENT_ID` set
as in bootstrap, apply both manifests to the existing stack:

```sh
docker stack deploy --compose-file docker-stack.yaml \
  --compose-file docker-stack.spotify.yaml im-listening
docker stack services im-listening
curl --fail --silent --show-error https://im-listening-api.perrysmithmoss.com/healthz
```

Once the new API task is healthy, sign in to the production site, open **Share
Music**, search for a known song, and confirm it returns results and you can
select one. The unauthenticated search request returns `401`. When signed in,
`503` with `Spotify search is not configured.` means the API has no loaded
credentials; `502` means it attempted the Spotify request and failed. For a
`502`, check the Spotify app credentials, quota and access from the VPS.

Record the updated service spec with
`sudo /usr/local/libexec/portfolio-release record im-listening`. Subsequent
image-only releases preserve the mounts. Include the override in future
administrator stack deployments to keep search enabled. To rotate credentials,
create new versioned Docker resources, update the `source` names in the override
and redeploy following the rotation steps below. To disable Spotify, redeploy
the base manifest alone and record the resulting service spec again. Older API
images ignore both file settings and leave manual song entry available.

## Rotate secrets and configuration

Pause releases, create new versioned Swarm secrets and change the stack's source
names while keeping the mount targets unchanged. For a database password
change, coordinate `\password` and the new database URL in a maintenance
window. For Redis, follow the infrastructure runbook's per-user overlapping-hash
rotation: deploy the reviewed ACL accepting both credentials, switch this API's
versioned URL secret, verify it, then retire the old hash. Redis restarts are
infrastructure maintenance operations. A new session signing key invalidates existing
browser sessions. For Resend, leave the previous key active until a live reset
email succeeds with the new key.

Deploy the reviewed stack with the current image digest. After services are
healthy, record the changed API policy as administrator with
`sudo /usr/local/libexec/portfolio-release record im-listening`. Verify a
restricted redeploy and remove old, unreferenced secrets after the rollback
window. Rotate the PostgreSQL CA config the same way if the shared CA changes.

## Roll out Google sign-in

### Google Cloud

Use `imlistening.emails@gmail.com` to administer the OAuth project and Google
Auth Platform consent settings. Keep development, staging and production on
separate Web application clients and isolate production credentials and project
access. Use one fixed HTTPS staging domain. Register each exact callback.

| Environment | App origin | Redirect URI |
| --- | --- | --- |
| Development | `http://localhost:3100` | `http://localhost:3100/api/auth/google/callback` |
| Staging | Fixed staging HTTPS origin | Staging origin plus `/api/auth/google/callback` |
| Production | `https://im-listening.vercel.app` | `https://im-listening.vercel.app/api/auth/google/callback` |

This server-side flow uses the Authorized redirect URIs list. Leave Authorized
JavaScript origins empty unless a separately approved browser integration needs
one. Use a fixed staging origin and an isolated client for preview sign-in
testing. In Google Auth Platform, complete
Branding, Audience and Data Access for `openid email`. Set a support address,
homepage, privacy policy and terms links. Verify ownership of the required
domains and complete any review Google requests before public rollout. Use an
owned frontend domain and update `CLIENT_ORIGIN` and the callback together if
Google cannot verify the current hosted domain. [Google OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server) · [Google brand verification](https://developers.google.com/identity/verification)

### VPS enablement and rotation

Production requires the Google OAuth client ID, client secret and proxy secret
at startup. Provision the proxy secret as a Swarm secret and as a sensitive,
server-only Vercel environment variable. Use a different value in each environment.
Apply the updated stack manifest with the currently verified API digest, then
promote the frontend with the Google proxy route before releasing the API that
requires it. The previous Google-capable API accepts the new frontend route
during the transition.
Check service health and record the spec with
`sudo /usr/local/libexec/portfolio-release record im-listening`. Restricted
releases update the image and preserve the configured credentials.

Deploy the reviewed Google-capable API image and frontend. Confirm the
migration applied and password sign-in and reset still work. This first release
requires users with older sessions to sign in again. To rotate the Google
secret, create a new versioned Swarm secret and update the source in
`docker-stack.yaml`, keeping the mount target. Deploy the stack, record the
spec, and verify a live sign-in before revoking the previous secret.

### Live verification and rollback

- Confirm the Vercel API route forwards Google form POSTs and the redirect to
  the callback GET on the frontend host. Test with a disposable flow before
  public rollout. The Traefik auth router disables access logs and traces for
  this path. Verify that Vercel, WAF, error monitoring, analytics and log drains
  exclude callback bodies, query strings and sensitive headers, including the
  proxy authorization header. The POST carries the code in the body and
  the GET URL carries only a short-lived receipt. [Vercel log drains](https://vercel.com/docs/drains/reference/logs) · [Traefik router logs](https://doc.traefik.io/traefik/observe/logs-and-access-logs/)
- Check that two independent client addresses get separate Google start limits
  through the frontend, and that direct VPS requests to the Google API are rejected.
- On a desktop and a mobile browser, check cancellation, new registration,
  returning sign-in, post return, reload, explicit linking and logout. Confirm
  the HTTPS cookie is Secure, HttpOnly, host-only, Path=/ and SameSite=Lax.
  Verify the same Google email cannot silently merge a password account.
- Track the API's redacted `Google sign-in:` events and HTTP 429/5xx rates.
  Check Google discovery, Redis and SMTP when retries or verification failures
  rise. Record the verified API digest, frontend deployment, browsers, date,
  results and rollback test in [the task log](tasks.md).
- Before accepting Google registrations, verify a fallback image against the
  migrated database. Check password sign-in and reset for password accounts,
  Google sign-in, and that password reset sends no email and cannot add a
  password for a Google-only account.
  In the `VPS Production` GitHub environment, set `API_ROLLBACK_ALLOWLIST` to
  the verified pairs, one `<sha256:digest> <40-character commit SHA>` per line.
  Keep a verified fallback in the running service before an update so Swarm's
  automatic rollback is safe as well.
- Redeploy a verified pair through the release workflow. A pre-Google image
  can grant password access to a Google-only account through email reset. Keep
  that image out of both manual and automatic rollback once Google registration
  is available. Retain the database migration and identity links.
