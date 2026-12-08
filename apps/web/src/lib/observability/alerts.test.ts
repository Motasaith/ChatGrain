import { describe, expect, it } from "vitest";
import { evaluateAlerts, nextAlertState, type Readings, type Thresholds } from "./alerts";

const limits: Thresholds = {
  diskPercent: 85,
  memoryPercent: 90,
  queueMinutes: 30,
  workerSeconds: 180,
  aiFailureShare: 0.3,
  aiFailureMin: 5,
};

const healthy: Readings = {
  diskUsedPercent: 15,
  memoryUsedPercent: 36,
  oldestQueuedMinutes: null,
  queuedJobs: 0,
  workerSilentSeconds: 4,
  recentAnswers: 40,
  answersWithModelFailure: 1,
  answersWithoutModel: 0,
};

const firing = (readings: Readings) =>
  evaluateAlerts(readings, limits)
    .filter((finding) => finding.firing)
    .map((finding) => finding.key);

describe("evaluateAlerts", () => {
  it("is quiet on a healthy server", () => {
    expect(firing(healthy)).toEqual([]);
  });

  it("only says crawls are stopped when the worker is down", () => {
    const worker = (silent: number) =>
      evaluateAlerts({ ...healthy, workerSilentSeconds: silent }, limits).find(
        (finding) => finding.key === "worker",
      )?.message;
    expect(worker(4)).not.toMatch(/not running/);
    expect(worker(600)).toMatch(/not running/);
  });

  it("fires for a full disk, low memory, a stuck queue and a dead worker", () => {
    expect(
      firing({
        ...healthy,
        diskUsedPercent: 91,
        memoryUsedPercent: 95,
        oldestQueuedMinutes: 45,
        queuedJobs: 3,
        workerSilentSeconds: 600,
      }),
    ).toEqual(["disk", "memory", "queue", "worker"]);
    expect(firing({ ...healthy, workerSilentSeconds: null })).toEqual(["worker"]);
  });

  it("needs both a share and a minimum count of AI failures", () => {
    // Two failures out of three answers is a high share but could be one blip.
    expect(firing({ ...healthy, recentAnswers: 3, answersWithModelFailure: 2 })).toEqual([]);
    // Six out of a hundred is a steady trickle, not an outage.
    expect(firing({ ...healthy, recentAnswers: 100, answersWithModelFailure: 6 })).toEqual([]);
    expect(firing({ ...healthy, recentAnswers: 20, answersWithModelFailure: 8 })).toEqual(["ai_providers"]);
  });
});

describe("nextAlertState", () => {
  const t0 = new Date("2026-12-08T10:00:00Z");
  const disk = (on: boolean) => [{ key: "disk" as const, firing: on, message: "Disk is 91% full." }];

  it("announces a problem once, again after six hours, and when it clears", () => {
    const first = nextAlertState(disk(true), {}, t0);
    expect(first.announce).toHaveLength(1);

    const later = nextAlertState(disk(true), first.state, new Date(t0.getTime() + 60 * 60 * 1000));
    expect(later.announce).toHaveLength(0);
    expect(later.state.disk?.since).toBe(t0.toISOString());

    const sixHours = nextAlertState(disk(true), later.state, new Date(t0.getTime() + 6 * 60 * 60 * 1000));
    expect(sixHours.announce).toHaveLength(1);

    const cleared = nextAlertState(disk(false), sixHours.state, new Date(t0.getTime() + 7 * 60 * 60 * 1000));
    expect(cleared.announce).toEqual([expect.objectContaining({ key: "disk", resolved: true })]);
    expect(nextAlertState(disk(false), cleared.state, t0).announce).toHaveLength(0);
  });
});
