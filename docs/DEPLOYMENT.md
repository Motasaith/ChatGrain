# Deploying ChatGrain

Merging to `main` is the deploy. Nobody needs access to the server.

## How a change reaches production

1. Work on a branch and open a pull request into `main`.
2. CI runs on the pull request: type check, lint, tests, build. Fix anything red
   before asking for review.
3. Merge the pull request. CI runs again on `main`, and when every check passes
   the **deploy** job ships that commit to the VPS.
4. Watch it under the repository's **Actions** tab. A deploy takes about
   5 minutes on top of the checks.

If the checks fail, nothing is deployed. If the build or the health check fails
on the server, the server puts the previous version back on its own and the job
fails, so a red deploy job means production is still running the last good
version.

## What the server does

The deploy job connects as `deploy`, whose key can only run
`/usr/local/sbin/chatgrain-deploy-entry`. That hands the commit to
`/opt/chatgrain-deploy/chatgrain-deploy.sh` (root-owned; reference copy:
`scripts/deploy/chatgrain-deploy.sh`), running as `app-chatgrain`, the only
user that owns ChatGrain's files. It:

- saves the running code and build, so it can roll back;
- copies the new code in, keeping everything that only exists on the server:
  `.env` files, `node_modules`, uploads (`.data`) and model caches (`.cache`);
- runs `npm ci` only if `package-lock.json` changed;
- runs `drizzle-kit migrate` only if something under `apps/web/drizzle` changed;
- builds, restarts `chatgrain`, `chatgrain-worker` and `chatgrain-voice`, and
  checks the site and the voice gateway answer;
- on failure, restores the saved version and restarts it.

Logs and the last five rollback archives are kept in
`/home/app-chatgrain/chatgrain-deploys` on the server.

## Rules for developers

- **Never commit secrets.** `.env` files are ignored by git and stay on the
  server. A new setting needs adding to the server's `.env` by an admin before
  the code that reads it is merged; add it to `.env.example` in the same PR.
- **Database changes go through migrations.** Change `schema.ts`, run
  `npm run db:generate -w @docent/web`, and commit the new file in
  `apps/web/drizzle`. Never use `db:push` against production.
- **Keep `main` deployable.** Anything merged goes live within minutes.

## Production layout (for admins)

- Cloudflare to port 5000 (nginx). nginx sends `/voice` to the voice gateway on
  3002 and everything else to Next.js on 5001. Cloudflare also reaches 3002
  directly for `/voice`; the firewall allows only Cloudflare's ranges on both.
- PM2, as the `app-chatgrain` user (its own daemon, boot service
  `pm2-app-chatgrain`): `chatgrain` (`next start --port 5001`),
  `chatgrain-worker`, `chatgrain-voice`. Definitions: `/etc/pm2-apps/chatgrain.json`.
- Postgres is backed up nightly at 02:30 UTC by `/usr/local/sbin/pg-backup.sh`,
  locally and to the R2 bucket.

## One-time setup (repository admin)

The deploy job needs three repository secrets, under
**Settings > Secrets and variables > Actions**:

| Secret | Value |
|---|---|
| `VPS_HOST` | the server's IP address |
| `VPS_SSH_KEY` | the private deploy key (handed over separately, never committed) |
| `VPS_KNOWN_HOSTS` | the server's SSH host key line, so the job can verify it |

Optionally create an environment named `production` under **Settings >
Environments** to require an approval before each deploy.

The matching public key is installed on the server in
`/home/deploy/.ssh/authorized_keys` as a forced command, and `deploy` may run
only that one script as `app-chatgrain` (`/etc/sudoers.d/chatgrain-deploy`), so
even a leaked copy of the private key can only run the deploy.

## Monitoring and logs

- **Answer traces.** Every reply stores how it was produced (search results and
  scores, the passages the model saw, which provider and model wrote it). See
  Admin > Answers. Kept for `ANSWER_TRACE_RETENTION_DAYS` (30).
- **Request ids.** Every log line written while answering a chat message carries
  `requestId`, the same id returned to the widget and stored on the trace. Crawl
  job lines carry `job:<job id>`. Search writes a summary line at `debug`; set
  `LOG_LEVEL=debug` in `.env` and restart to see it, and set it back afterwards.
- **Alerts.** The web process checks disk, memory, the crawl queue, the worker
  heartbeat and AI provider failures every `ALERT_INTERVAL_SECONDS` (300). See
  Admin > System for thresholds and where alerts are sent. Set
  `ALERT_WEBHOOK_URL` to post them to Slack, Discord or Google Chat, and configure
  outbound e-mail to have them sent to `ADMIN_EMAILS`.
- **Sentry issues in Admin.** Errors already reach Sentry through `SENTRY_DSN`.
  The Admin panel that lists them also needs `SENTRY_AUTH_TOKEN` (a Sentry
  "internal integration" or user token with `event:read` and `project:read`),
  plus `SENTRY_ORG` and `SENTRY_PROJECT`.
- **Deployed commit.** The deploy writes `apps/web/REVISION`; Admin > System
  shows it. The installed copy of `chatgrain-deploy.sh` must be updated by hand
  to pick up this step.
- **Log rotation.** Install `deploy/logrotate/chatgrain-pm2` as described at the
  top of that file. PM2's own log files otherwise grow without limit.
