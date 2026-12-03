#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

scratch=$(mktemp -d)
redis_pid=
db_started=
cleanup() {
  if [ -n "$redis_pid" ]; then kill "$redis_pid" 2>/dev/null || true; fi
  if [ -n "$db_started" ]; then pg_ctl -D "$scratch/postgres" -m fast -w stop >/dev/null; fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

case "${1:-}" in
  --standalone)
    initdb -D "$scratch/postgres" -U im_listening -A trust --no-instructions >/dev/null
    pg_ctl -D "$scratch/postgres" -l "$scratch/postgres.log" -o "-h 127.0.0.1 -p 5433 -k $scratch" -w start
    db_started=1
    createdb -h 127.0.0.1 -p 5433 -U im_listening im_listening
    redis-server --bind 127.0.0.1 --port 6380 --save '' --appendonly no >"$scratch/redis.log" 2>&1 &
    redis_pid=$!
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
      if redis-cli -p 6380 ping >/dev/null 2>&1; then break; fi
      kill -0 "$redis_pid"
      sleep 1
    done
    kill -0 "$redis_pid"
    test "$(redis-cli -p 6380 ping)" = PONG
    ;;
  "") ;;
  *) exit 2 ;;
esac

export NEXT_TELEMETRY_DISABLED=1
export APP_REVISION=0123456789abcdef0123456789abcdef01234567
export VERCEL_GIT_COMMIT_SHA=$APP_REVISION
export VERCEL_URL=im-listening-w9af-fixture-perrysmithmoss-projects.vercel.app

./scripts/setup-local.sh
npm ci --prefix server
npm ci --prefix client
npm audit --prefix server
npm audit --prefix client
npm run db:migrate --prefix server
npm run build --prefix server
npm test --prefix server
cp -R client/graphql/generated "$scratch/generated"
npm run gen --prefix client
diff -r "$scratch/generated" client/graphql/generated
npm run lint --prefix client
npm run build --prefix client
node --test client/tests/returnPath.test.mjs
node --test scripts/production-smoke.test.mjs scripts/local-smoke.test.mjs
