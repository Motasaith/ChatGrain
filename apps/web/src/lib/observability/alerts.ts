import { readFileSync, statfsSync } from "node:fs";
import { freemem, totalmem } from "node:os";
import { eq, sql } from "drizzle-orm";
import { getAdminEmails } from "@/lib/auth/admin-emails";
import { db } from "@/lib/db/client";
import { systemState } from "@/lib/db/schema";
import { logger } from "./logger";
import { recordSystemLog } from "./system-log";

/**
 * Server alerts: the disk filling, memory running out, crawl jobs piling up,
 * the worker stopping, and the AI providers failing.
 *
 * Each was previously something somebody had to notice by opening the
 * dashboard or the server. Now a check runs every few minutes in the web
 * process (not the worker, which cannot report its own death), and a problem
 * is announced once when it starts, again every few hours while it lasts, and
 * once when it clears. Announced means: an error in the operational log, an
 * event in Sentry (which can e-mail the team on its own), an e-mail to
 * ADMIN_EMAILS when outbound mail is configured, and a POST to
 * ALERT_WEBHOOK_URL when one is set.
 */

export type AlertKey = "disk" | "memory" | "queue" | "worker" | "ai_providers";

export type Readings = {
  diskUsedPercent: number | null;
  memoryUsedPercent: number | null;
  /** Minutes the oldest due crawl job has been waiting to be picked up. */
  oldestQueuedMinutes: number | null;
  queuedJobs: number;
  /** Seconds since the worker's last heartbeat; null when it never beat. */
  workerSilentSeconds: number | null;
  /** Answers in the last 15 minutes, and how many hit a model failure. */
  recentAnswers: number;
  answersWithModelFailure: number;
  /** Answers no model could write, so text was pasted or the reply declined. */
  answersWithoutModel: number;
};

export type Thresholds = {
  diskPercent: number;
  memoryPercent: number;
  queueMinutes: number;
  workerSeconds: number;
  /** Share of recent answers with a model failure, and the minimum count. */
  aiFailureShare: number;
  aiFailureMin: number;
};

export type AlertFinding = { key: AlertKey; firing: boolean; message: string };

export type AlertState = Partial<
  Record<
    AlertKey,
    { firing: boolean; since: string; lastNotifiedAt: string | null; message: string }
  >
>;

function envNumber(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function alertThresholds(): Thresholds {
  return {
    diskPercent: envNumber("ALERT_DISK_PERCENT", 85),
    memoryPercent: envNumber("ALERT_MEMORY_PERCENT", 90),
    queueMinutes: envNumber("ALERT_QUEUE_MINUTES", 30),
    workerSeconds: envNumber("ALERT_WORKER_SECONDS", 180),
    aiFailureShare: envNumber("ALERT_AI_FAILURE_SHARE", 0.3),
    aiFailureMin: envNumber("ALERT_AI_FAILURE_MIN", 5),
  };
}

/** What is wrong right now. Pure, so every threshold can be tested. */
export function evaluateAlerts(readings: Readings, limits: Thresholds): AlertFinding[] {
  const findings: AlertFinding[] = [];
  const disk = readings.diskUsedPercent;
  findings.push({
    key: "disk",
    firing: disk !== null && disk >= limits.diskPercent,
    message:
      disk === null
        ? "Disk usage could not be read."
        : `Disk is ${disk.toFixed(0)}% full (alert at ${limits.diskPercent}%).`,
  });
  const memory = readings.memoryUsedPercent;
  findings.push({
    key: "memory",
    firing: memory !== null && memory >= limits.memoryPercent,
    message:
      memory === null
        ? "Memory usage could not be read."
        : `Memory is ${memory.toFixed(0)}% used (alert at ${limits.memoryPercent}%).`,
  });
  const waited = readings.oldestQueuedMinutes;
  findings.push({
    key: "queue",
    firing: waited !== null && waited >= limits.queueMinutes,
    message:
      waited === null
        ? "No crawl jobs are waiting."
        : `${readings.queuedJobs} crawl ${readings.queuedJobs === 1 ? "job is" : "jobs are"} waiting; the oldest for ${Math.round(waited)} minutes (alert at ${limits.queueMinutes}).`,
  });
  const silent = readings.workerSilentSeconds;
  const workerDown = silent === null || silent >= limits.workerSeconds;
  findings.push({
    key: "worker",
    firing: workerDown,
    message:
      silent === null
        ? "The worker has never reported in. Crawls and scheduled syncs are not running."
        : `The worker last reported ${Math.round(silent)} seconds ago (alert at ${limits.workerSeconds}).${workerDown ? " Crawls and scheduled syncs are not running." : ""}`,
  });
  const failing = readings.answersWithModelFailure;
  const share = readings.recentAnswers ? failing / readings.recentAnswers : 0;
  findings.push({
    key: "ai_providers",
    firing: failing >= limits.aiFailureMin && share >= limits.aiFailureShare,
    message: `${failing} of ${readings.recentAnswers} answers in the last 15 minutes hit an AI model failure (timeout, error or empty reply)${
      readings.answersWithoutModel ? `, and ${readings.answersWithoutModel} could not be written by any model` : ""
    }.`,
  });
  return findings;
}

const RENOTIFY_MS = 6 * 60 * 60 * 1000;

/**
 * Which findings need announcing, and the state to store afterwards.
 * Announced: a problem starting, a problem still there after six hours, and a
 * problem clearing. Not announced: every check that finds the same thing.
 */
export function nextAlertState(findings: AlertFinding[], previous: AlertState, now: Date) {
  const state: AlertState = {};
  const announce: Array<AlertFinding & { resolved: boolean }> = [];
  for (const finding of findings) {
    const before = previous[finding.key];
    if (finding.firing) {
      const due =
        !before?.firing ||
        !before.lastNotifiedAt ||
        now.getTime() - Date.parse(before.lastNotifiedAt) >= RENOTIFY_MS;
      state[finding.key] = {
        firing: true,
        since: before?.firing ? before.since : now.toISOString(),
        lastNotifiedAt: due ? now.toISOString() : (before?.lastNotifiedAt ?? null),
        message: finding.message,
      };
      if (due) announce.push({ ...finding, resolved: false });
    } else {
      if (before?.firing) announce.push({ ...finding, resolved: true });
      state[finding.key] = {
        firing: false,
        since: before?.firing ? now.toISOString() : (before?.since ?? now.toISOString()),
        lastNotifiedAt: before?.lastNotifiedAt ?? null,
        message: finding.message,
      };
    }
  }
  return { state, announce };
}

function diskUsedPercent() {
  try {
    const stats = statfsSync("/");
    const total = stats.blocks * stats.bsize;
    const free = stats.bavail * stats.bsize;
    return total > 0 ? ((total - free) / total) * 100 : null;
  } catch {
    return null;
  }
}

function memoryUsedPercent() {
  // MemAvailable counts reclaimable page cache as free, which `freemem` does
  // not; on a database server freemem alone reads as permanently full.
  try {
    const info = readFileSync("/proc/meminfo", "utf8");
    const total = Number(/MemTotal:\s+(\d+)/.exec(info)?.[1]);
    const available = Number(/MemAvailable:\s+(\d+)/.exec(info)?.[1]);
    if (total > 0 && Number.isFinite(available)) return ((total - available) / total) * 100;
  } catch {
    // Not Linux; fall through.
  }
  const total = totalmem();
  return total > 0 ? ((total - freemem()) / total) * 100 : null;
}

export async function collectReadings(): Promise<Readings> {
  const [row] = await db.execute<{
    queuedJobs: number;
    oldestQueuedMinutes: number | null;
    workerSilentSeconds: number | null;
    recentAnswers: number;
    answersWithModelFailure: number;
    answersWithoutModel: number;
  }>(sql`
    select
      (select count(*)::int from crawl_jobs
        where status = 'queued' and next_attempt_at <= now()) as "queuedJobs",
      (select extract(epoch from now() - min(next_attempt_at)) / 60 from crawl_jobs
        where status = 'queued' and next_attempt_at <= now()) as "oldestQueuedMinutes",
      (select extract(epoch from now() - updated_at) from system_state
        where key = 'worker') as "workerSilentSeconds",
      (select count(*)::int from answer_traces
        where created_at > now() - interval '15 minutes') as "recentAnswers",
      (select count(*)::int from answer_traces
        where created_at > now() - interval '15 minutes' and llm_failures > 0) as "answersWithModelFailure",
      (select count(*)::int from answer_traces
        where created_at > now() - interval '15 minutes'
          and path in ('extractive', 'list_fallback')) as "answersWithoutModel"
  `);
  return {
    diskUsedPercent: diskUsedPercent(),
    memoryUsedPercent: memoryUsedPercent(),
    queuedJobs: Number(row?.queuedJobs ?? 0),
    oldestQueuedMinutes: row?.oldestQueuedMinutes === null || row?.oldestQueuedMinutes === undefined
      ? null
      : Number(row.oldestQueuedMinutes),
    workerSilentSeconds: row?.workerSilentSeconds === null || row?.workerSilentSeconds === undefined
      ? null
      : Number(row.workerSilentSeconds),
    recentAnswers: Number(row?.recentAnswers ?? 0),
    answersWithModelFailure: Number(row?.answersWithModelFailure ?? 0),
    answersWithoutModel: Number(row?.answersWithoutModel ?? 0),
  };
}

export async function readAlertState(): Promise<{ state: AlertState; checkedAt: string | null; readings?: Readings }> {
  const [row] = await db
    .select({ value: systemState.value, updatedAt: systemState.updatedAt })
    .from(systemState)
    .where(eq(systemState.key, "alerts"))
    .limit(1);
  const value = (row?.value ?? {}) as { state?: AlertState; readings?: Readings };
  return {
    state: value.state ?? {},
    readings: value.readings,
    checkedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

async function announce(finding: AlertFinding & { resolved: boolean }) {
  const title = finding.resolved
    ? `Resolved: ${finding.key.replace("_", " ")}`
    : `ALERT: ${finding.key.replace("_", " ")}`;
  const text = `${title}. ${finding.message}`;
  await recordSystemLog(finding.resolved ? "info" : "error", text, { alert: finding.key }, "docent-web");
  if (!finding.resolved) {
    try {
      const Sentry = await import("@sentry/nextjs");
      Sentry.captureMessage(text, { level: "error", tags: { alert: finding.key } });
    } catch {
      // Sentry is optional.
    }
  }
  const webhook = process.env.ALERT_WEBHOOK_URL?.trim();
  if (webhook) {
    try {
      // `text` for Slack and Google Chat, `content` for Discord.
      await fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, content: text }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      logger.warn({ error }, "Alert webhook failed");
    }
  }
  try {
    const { mailerConfigured, sendSupportEmail } = await import("@/lib/support/mailer");
    if (mailerConfigured()) {
      for (const to of getAdminEmails()) {
        await sendSupportEmail({ to, subject: `ChatGrain ${title}`, text: `${text}\n\nChecked at ${new Date().toISOString()}.` });
      }
    }
  } catch (error) {
    logger.warn({ error }, "Alert e-mail failed");
  }
}

export async function runAlertCheck(now = new Date()) {
  const readings = await collectReadings();
  const findings = evaluateAlerts(readings, alertThresholds());
  const previous = await readAlertState();
  const { state, announce: toAnnounce } = nextAlertState(findings, previous.state, now);
  await db
    .insert(systemState)
    .values({ key: "alerts", value: { state, readings }, updatedAt: now })
    .onConflictDoUpdate({ target: systemState.key, set: { value: { state, readings }, updatedAt: now } });
  for (const finding of toAnnounce) await announce(finding);
  return { readings, findings, announced: toAnnounce };
}

let started = false;

/** Starts the periodic check. Off with ALERTS=off; every ALERT_INTERVAL_SECONDS (300). */
export function startAlertChecks() {
  if (started || process.env.ALERTS?.trim().toLowerCase() === "off") return;
  started = true;
  const interval = envNumber("ALERT_INTERVAL_SECONDS", 300) * 1000;
  const tick = () =>
    void runAlertCheck().catch((error) => logger.warn({ error }, "Alert check failed"));
  // The first check waits a minute so a restart does not report the worker
  // missing while it is still starting.
  setTimeout(() => {
    tick();
    setInterval(tick, interval).unref();
  }, 60_000).unref();
}
