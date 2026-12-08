import { readFileSync } from "node:fs";
import { join } from "node:path";
import packageJson from "../../package.json" with { type: "json" };

/**
 * The version this build reports.
 *
 * Read from the package rather than typed in. The literal used to say "0.2.0"
 * for two releases, which is worse than reporting nothing: a version string is
 * only ever consulted by somebody trying to work out which build they are
 * looking at, so a stale one actively misleads the one person who needs it.
 *
 * `.version` explicitly, and that is the point of this file. `/api/health` had
 * `process.env.npm_package_version ?? packageJson`, where the fallback is the
 * whole parsed package - every dependency and its range - returned from an
 * endpoint that needs no authentication. It never fired in practice because
 * PM2 starts the app through npm, which sets the variable. It would have fired
 * the first time anybody ran the server with plain `node`.
 *
 * Note that this is the *tagged* version. Open releases deliberately do not
 * bump it, so a server running 0.5.0 work reports 0.3.0 - which is why the
 * admin dashboard explains the difference rather than showing this alone.
 */
export const APP_VERSION: string =
  process.env.npm_package_version?.trim() || packageJson.version;

/**
 * The commit this server is running, and when it was deployed.
 *
 * The tagged version above cannot tell two deploys of the same release apart,
 * and "was the fix live when that answer was given" is exactly the question
 * it gets asked. The deploy writes `REVISION` next to the app (commit on the
 * first line, deploy time on the second); `APP_COMMIT` overrides it. Null on
 * a development checkout, which is honest: nothing was deployed.
 */
function readRevision(): { commit: string | null; deployedAt: string | null } {
  const fromEnv = process.env.APP_COMMIT?.trim();
  if (fromEnv && /^[0-9a-f]{7,40}$/i.test(fromEnv)) {
    return { commit: fromEnv.slice(0, 12), deployedAt: null };
  }
  for (const dir of [process.cwd(), join(process.cwd(), "apps", "web")]) {
    try {
      const [commit = "", deployedAt = ""] = readFileSync(join(dir, "REVISION"), "utf8")
        .split(/\r?\n/)
        .map((line) => line.trim());
      if (/^[0-9a-f]{7,40}$/i.test(commit)) {
        return {
          commit: commit.slice(0, 12),
          deployedAt: Number.isFinite(Date.parse(deployedAt)) ? deployedAt : null,
        };
      }
    } catch {
      // Not deployed from a release archive; try the next location.
    }
  }
  return { commit: null, deployedAt: null };
}

const revision = readRevision();

export const APP_REVISION: string | null = revision.commit;
export const APP_DEPLOYED_AT: string | null = revision.deployedAt;
