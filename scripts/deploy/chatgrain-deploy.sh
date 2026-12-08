DELETE 2
DELETE 1
#!/usr/bin/env bash
# ChatGrain production deploy.
#
# Installed on the VPS as /opt/chatgrain-deploy/chatgrain-deploy.sh (root-owned)
# and run as app-chatgrain via /usr/local/sbin/chatgrain-deploy-entry, by the
# GitHub Actions deploy job through an SSH key that can run nothing else (a
# forced command in /home/deploy/.ssh/authorized_keys). The job streams the
# commit as a tar.gz on stdin and passes the commit SHA as the SSH command.
#
# This copy in the repository is the reference. Editing it here does not
# change the server: the installed copy is updated by hand, on purpose, so a
# push to main can change the application but not the way it is deployed.
#
# What it does, in order:
#   1. Takes a lock, so two pushes never deploy over each other.
#   2. Saves the current code and build to a rollback archive (last 5 kept).
#   3. Copies the new code over the old, keeping .env files, node_modules,
#      uploads and model caches that live only on the server.
#   4. Runs `npm ci` only when package-lock.json changed, and database
#      migrations only when apps/web/drizzle changed.
#   5. Builds, restarts the three PM2 processes, and checks they answer.
#   6. On any failure after step 2, restores the archive and restarts, so the
#      site goes back to the last version that worked.
set -Eeuo pipefail
# A forced-command session gets a minimal environment; pm2 and node live here.
export PATH="/usr/local/bin:/usr/bin:/bin:$HOME/.local/bin:$PATH"
# onnxruntime-node would otherwise try to fetch a CUDA build that no longer
# exists (404), failing `npm ci`. The server has no GPU and does not need it.
export ONNXRUNTIME_NODE_INSTALL_CUDA=skip

APP=/var/www/chatgrain
WEB="$APP/apps/web"
export HOME=/home/app-chatgrain
STATE=/home/app-chatgrain/chatgrain-deploys
SHA=$(printf '%s' "${1:-${SSH_ORIGINAL_COMMAND:-manual}}" | tr -cd 'a-f0-9' | cut -c1-12)
SHA=${SHA:-manual}
STAMP=$(date -u +%Y%m%d-%H%M%S)
mkdir -p "$STATE"
LOG="$STATE/deploy-$STAMP-$SHA.log"
BACKUP="$STATE/before-$STAMP.tgz"
WORK=$(mktemp -d)
ROLLBACK_READY=0

say() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$LOG"; }
run() { "$@" >>"$LOG" 2>&1; }

cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

healthy() {
  local web voice
  for _ in $(seq 1 45); do
    sleep 2
    web=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:5000/ || true)
    voice=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:3002/voice/health || true)
    [ "$web" = "200" ] && [ "$voice" = "200" ] && return 0
  done
  say "health check failed: web=$web voice=$voice"
  return 1
}

restart_apps() {
  run pm2 restart chatgrain chatgrain-worker chatgrain-voice --update-env </dev/null
  run pm2 save </dev/null
}

rollback() {
  say "ROLLING BACK to the code and build saved before this deploy"
  mkdir -p "$WORK/restore"
  tar xzf "$BACKUP" -C "$WORK/restore"
  rsync -a --delete \
    --exclude=node_modules --exclude='.env*' --exclude=.git \
    --exclude=.data --exclude=.cache \
    "$WORK/restore/" "$APP/" >>"$LOG" 2>&1
  if [ "${LOCK_CHANGED:-0}" = "1" ]; then
    say "reinstalling the previous dependencies"
    (cd "$APP" && run npm ci --no-audit --no-fund) || say "npm ci during rollback failed"
  fi
  restart_apps
  if healthy; then say "rollback finished, previous version is serving"; else say "ROLLBACK ALSO UNHEALTHY, needs a person"; fi
}

on_error() {
  local line=$1
  say "deploy failed at line $line"
  if [ "$ROLLBACK_READY" = "1" ]; then rollback; fi
  say "log: $LOG"
  exit 1
}
trap 'on_error $LINENO' ERR

exec 9>/tmp/chatgrain-deploy.lock
if ! flock -n 9; then
  say "another deploy is still running; try again when it finishes"
  exit 1
fi

say "deploying $SHA"
cat > "$WORK/release.tgz"
mkdir "$WORK/src"
tar xzf "$WORK/release.tgz" -C "$WORK/src"
test -f "$WORK/src/apps/web/package.json" || { say "the upload is not a ChatGrain checkout"; exit 1; }

say "saving rollback archive"
tar czf "$BACKUP" -C "$APP" \
  --exclude=./node_modules --exclude=./apps/web/node_modules \
  --exclude='./.env*' --exclude='./apps/web/.env*' --exclude=./.git \
  --exclude=./apps/web/.next/cache --exclude=./.data --exclude=./apps/web/.data \
  --exclude=./.cache --exclude=./apps/web/.cache .
ls -1t "$STATE"/before-*.tgz | tail -n +6 | xargs -r rm -f
ls -1t "$STATE"/deploy-*.log | tail -n +31 | xargs -r rm -f
cp "$APP/package-lock.json" "$WORK/lock-before"
ROLLBACK_READY=1

MIGRATIONS_BEFORE=$(cd "$WEB" && find drizzle -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum)

say "copying new code"
rsync -a --delete \
  --exclude=node_modules --exclude='.env*' --exclude=.git \
  --exclude=.next --exclude=.data --exclude=.cache --exclude='*.log' \
  --exclude=tsconfig.tsbuildinfo --exclude=next-env.d.ts \
  "$WORK/src/" "$APP/" >>"$LOG" 2>&1

LOCK_CHANGED=0
if ! cmp -s "$APP/package-lock.json" "$WORK/lock-before"; then
  LOCK_CHANGED=1
  say "package-lock.json changed: npm ci"
  (cd "$APP" && run npm ci --no-audit --no-fund)
fi

MIGRATIONS_AFTER=$(cd "$WEB" && find drizzle -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum)
if [ "$MIGRATIONS_BEFORE" != "$MIGRATIONS_AFTER" ]; then
  say "database migrations changed: running drizzle-kit migrate"
  DATABASE_URL=$(grep -m1 '^DATABASE_URL=' "$WEB/.env" | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')
  (cd "$WEB" && DATABASE_URL="$DATABASE_URL" run npx drizzle-kit migrate)
fi

# The commit and deploy time, read by the app (src/lib/version.ts) and shown
# in Admin > System and on every answer trace. Written after the copy, which
# deletes files that are not in the release.
printf '%s
%s
' "$SHA" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$WEB/REVISION"

say "building"
(cd "$WEB" && run npm run build)

say "restarting"
restart_apps
if ! healthy; then
  false
fi

ROLLBACK_READY=0
say "deployed $SHA successfully"
