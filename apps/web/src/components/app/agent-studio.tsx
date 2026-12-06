"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAskDialog } from "@/components/app/ask-dialog";
import { CopyButton } from "@/components/app/copy-button";
import { agentDisplayStatus } from "@/lib/agents/display-status";
import { pageLimitOptions } from "@/lib/agents/page-limit-options";
import { SourcePages } from "@/components/app/source-pages";
import {
  ArrowLeft,
  AlertTriangle,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  CircleStop,
  Code2,
  ExternalLink,
  FileText,
  Globe2,
  ListTree,
  LoaderCircle,
  MessageSquare,
  Palette,
  Pin,
  Plus,
  RefreshCw,
  Save,
  Settings2,
  SlidersHorizontal,
  DatabaseZap,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { ChatPanel } from "@/components/chat/chat-panel";
import { BusinessHoursEditor } from "@/components/app/business-hours-editor";
import { deleteConfirmationMatches } from "@/lib/agents/confirm-delete";
import { normaliseBusinessHours, type BusinessHours } from "@/lib/support/business-hours";
import { normalizeUrlInput } from "@/lib/security/normalize-url";

type Agent = {
  id: string;
  name: string;
  description: string;
  status: "draft" | "training" | "ready" | "error" | "paused";
  systemPrompt: string;
  welcomeMessage: string;
  fallbackMessage: string;
  primaryColor: string;
  logoUrl: string | null;
  iconUrl: string | null;
  widgetPosition: string;
  teaserMessages: string[];
  attentionMessage: string;
  suggestedQuestions: string[];
  helpCenterEnabled: boolean;
  helpCenterGreeting: string;
  showBranding: boolean;
  collectFeedback: boolean;
  followUpSuggestions: boolean;
  businessHours: BusinessHours | null;
  llmBaseUrl: string | null;
  hasCustomKey?: boolean;
  showCitations: boolean;
  strictMode: boolean;
  allowedDomains: string[];
  modelProvider: string;
  modelName: string | null;
  temperature: number;
};

type Source = {
  id: string;
  type: string;
  name: string;
  rootUrl: string | null;
  status: string;
  pageLimit: number;
  /** Hours between automatic re-crawls; null means never. */
  refreshIntervalHours: number | null;
  /** A sitemap the operator supplied, tried before anything is guessed. */
  sitemapUrl: string | null;
  renderJs: string;
  metadata: Record<string, unknown> | null;
  errorMessage: string | null;
  lastSyncedAt: Date | string | null;
  documentCount: number;
};

type Job = {
  id: string;
  sourceId: string;
  status: string;
  phase:
    | "queued"
    | "discovering"
    | "crawling"
    | "parsing"
    | "embedding"
    | "indexing"
    | "done";
  progress: number;
  pagesDiscovered: number;
  pagesProcessed: number;
  pagesSkipped: number;
  pagesFailed: number;
  pagesEmbedded: number;
  chunksIndexed: number;
  errorMessage: string | null;
  /** Serialised from the server on load, an ISO string over the API. */
  cancelRequestedAt?: Date | string | null;
};

type UploadFile = {
  id: string;
  sourceId: string;
  name: string;
  status: string;
  phase: Job["phase"];
  progress: number;
  pagesDiscovered: number;
  pagesProcessed: number;
  pagesEmbedded: number;
  pagesSkipped: number;
  chunksIndexed: number;
  errorMessage: string | null;
  stopping: boolean;
};

type UploadBatch = {
  batchId: string;
  files: UploadFile[];
  total: number;
  finished: number;
  failed: number;
  cancelled: number;
  chunksIndexed: number;
  progress: number;
  active: number;
};

type CrawlPageRow = {
  url: string;
  title: string | null;
  reason?: string | null;
  outcome: string;
};

type WorkerStatus = {
  id: string | null;
  memoryMb: number | null;
  secondsSinceHeartbeat: number | null;
  /** False means the job's holder is gone and it is waiting to be recovered. */
  holdsThisJob: boolean;
  /** Seconds until another worker may take an abandoned job over. */
  reclaimInSeconds: number | null;
};

type JobDetail = {
  outcomes: Partial<Record<string, number>>;
  problemPages: CrawlPageRow[];
  recentPages: CrawlPageRow[];
  worker?: WorkerStatus;
  /** Pages already committed for this run; a resume will not repeat them. */
  durablePages?: number;
  secondsSinceProgress?: number;
};

/** What each phase is actually doing, so a stall points somewhere specific. */
const PHASE_LABEL: Record<Job["phase"], string> = {
  queued: "Waiting for the worker",
  discovering: "Finding pages",
  crawling: "Fetching pages",
  parsing: "Reading the file",
  embedding: "Learning the content",
  indexing: "Writing the search index",
  done: "Finished",
};

/**
 * The same phases in the past tense, for after they have happened.
 *
 * A chip reading "Fetching pages" next to a finished job is not a label, it is
 * a claim - and an untrue one. It was left in the present tense whatever the
 * state, so a completed crawl looked exactly like a running one and the panel
 * appeared stuck at the last step. Past tense plus a tick says the thing that
 * is actually true.
 */
const PHASE_DONE_LABEL: Record<Job["phase"], string> = {
  queued: "Queued",
  discovering: "Pages found",
  crawling: "Pages fetched",
  parsing: "File read",
  embedding: "Content learned",
  indexing: "Search index written",
  done: "Finished",
};

/**
 * A file job and a crawl job run the same stages under different names, and
 * showing "Fetching pages" over an uploaded PDF is worse than showing nothing.
 */
const READ_PHASE = { file: "parsing", website: "crawling" } as const;

type PinnedAnswer = {
  id: string;
  title: string;
  questions: string[];
  answer: string;
  useCount: number;
};

const tabs = [
  ["knowledge", "Knowledge", BookOpen],
  ["playground", "Playground", MessageSquare],
  ["behavior", "Behavior", SlidersHorizontal],
  ["appearance", "Appearance", Palette],
  ["deploy", "Deploy", Code2],
] as const;

export function AgentStudio({
  initialAgent,
  initialSources,
  initialJob,
  previewToken,
  initialPinned,
  isAdmin,
  canRemoveBranding,
  origin,
  crawlLimit,
  fileLimitLabel,
}: {
  initialAgent: Agent;
  initialSources: Source[];
  initialJob?: Job | null;
  previewToken: string;
  initialPinned: PinnedAnswer[];
  isAdmin: boolean;
  /** Plan includes hiding "Powered by ChatGrain" (Scale or a trial). */
  canRemoveBranding: boolean;
  /** This installation's public origin, resolved on the server. */
  origin: string;
  crawlLimit: number;
  fileLimitLabel: string;
}) {
  const router = useRouter();
  const [agent, setAgent] = useState(initialAgent);
  const [sources, setSources] = useState(initialSources);
  const [job, setJob] = useState(initialJob);
  /**
   * Adopts a different job when the server reports one.
   *
   * `useState(initialJob)` reads its argument on the first render and ignores
   * it ever after, so `router.refresh()` - which this component calls from
   * seven places - re-ran the server query and then threw the result away.
   * After approving a review that was the whole bug: the server knew the job
   * had moved to "queued", the client still believed "awaiting_review", and the
   * progress poll only runs for a job that is queued or running. So the crawl
   * ran with nothing on screen, and the button looked broken.
   *
   * Compared by id, not by value. While a job is live the poll is the fresher
   * source and must win; a *different* id means the server is talking about a
   * job this component has never seen, which is exactly when to take it.
   *
   * Adjusting state during render rather than in an effect is React's own
   * prescription for this, and it re-renders before anything is painted.
   */
  const [trackedJobId, setTrackedJobId] = useState(initialJob?.id);
  if (initialJob?.id !== trackedJobId) {
    setTrackedJobId(initialJob?.id);
    setJob(initialJob);
  }
  const [jobDetail, setJobDetail] = useState<JobDetail>();
  const [pinned, setPinned] = useState(initialPinned);
  const [tab, setTab] = useState<(typeof tabs)[number][0]>(
    initialAgent.status === "ready" ? "playground" : "knowledge",
  );
  const [sourceUrl, setSourceUrl] = useState("");
  // For the admin-only model picker: the provider's model list and the
  // platform's main model, which an empty field means.
  const [platformModels, setPlatformModels] = useState<{ models: string[]; main: string }>({
    models: [],
    main: "",
  });
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    fetch("/api/admin/llm-settings")
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (cancelled || !payload?.data) return;
        setPlatformModels({
          models: payload.data.models ?? [],
          main: payload.data.settings?.primary?.model ?? "",
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);
  const [sourcePageLimit, setSourcePageLimit] = useState(
    isAdmin ? crawlLimit : Math.min(100, crawlLimit),
  );
  const [saving, setSaving] = useState(false);
  const [removingSourceId, setRemovingSourceId] = useState("");
  /** The source whose page inventory is open, or null. */
  const [pagesFor, setPagesFor] = useState<Source | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [workerHealthy, setWorkerHealthy] = useState<boolean | null>(null);
  const { ask, dialog } = useAskDialog();
  /**
   * The starter question the playground has been asked to send.
   *
   * The nonce is what makes clicking the same question twice work: the panel
   * watches for a change, and an unchanged string is not one.
   */
  const [askRequest, setAskRequest] = useState<{
    question: string;
    nonce: number;
  } | null>(null);
  const [textOpen, setTextOpen] = useState(false);
  const [textName, setTextName] = useState("");
  const [textContent, setTextContent] = useState("");
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [pinnedQuestion, setPinnedQuestion] = useState("");
  const [pinnedAnswer, setPinnedAnswer] = useState("");
  const [uploadBatch, setUploadBatch] = useState<string>();
  const [batch, setBatch] = useState<UploadBatch>();
  const [pendingUpload, setPendingUpload] = useState<{
    files: File[];
    conflicts: string[];
  }>();
  const [confirmStop, setConfirmStop] = useState<"job" | "batch">();
  const [stopping, setStopping] = useState(false);

  const jobId = job?.id;
  const jobStatus = job?.status;
  // A finished job still has results worth reading, but polling has stopped by
  // then - so fetch the summary once when the page loads with no detail yet.
  useEffect(() => {
    if (!jobId || jobDetail) return;
    let cancelled = false;
    void (async () => {
      const response = await fetch(`/api/jobs/${jobId}`);
      if (!response.ok || cancelled) return;
      const payload = await response.json() as { data: JobDetail };
      setJobDetail({
        outcomes: payload.data.outcomes ?? {},
        problemPages: payload.data.problemPages ?? [],
        recentPages: payload.data.recentPages ?? [],
        worker: payload.data.worker,
        durablePages: payload.data.durablePages,
        secondsSinceProgress: payload.data.secondsSinceProgress,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [jobId, jobDetail]);

  // A batch is one job per file, so a single unreadable PDF fails alone. The
  // roll-up is computed server side to keep this to one request per tick.
  useEffect(() => {
    if (!uploadBatch) return;
    let stopped = false;
    const poll = async () => {
      const response = await fetch(`/api/jobs/batch/${uploadBatch}`);
      if (stopped) return;
      // Stopping a job deletes the source it was indexing, and the job row
      // goes with it. Returning here without clearing state left the panel
      // frozen on its last render - which, for a stop, is "Stopping…" forever.
      if (response.status === 404) {
        stopped = true;
        window.clearInterval(timer);
        setBatch(undefined);
        setUploadBatch(undefined);
        setAgent((current) => ({ ...current, status: "ready" }));
        router.refresh();
        return;
      }
      if (!response.ok) return;
      const payload = (await response.json()) as { data: UploadBatch };
      setBatch(payload.data);
      if (payload.data.active === 0) {
        stopped = true;
        window.clearInterval(timer);
        setAgent((current) => ({
          ...current,
          status: payload.data.failed === payload.data.total
            ? "error"
            : "ready",
        }));
        router.refresh();
      }
    };
    const timer = window.setInterval(poll, 1800);
    void poll();
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [uploadBatch, router]);

  async function stopTraining(scope: "job" | "batch") {
    setStopping(true);
    setError("");
    const target = scope === "batch" ? batch?.files[0]?.id : jobId;
    if (target) {
      const response = await fetch(`/api/jobs/${target}/cancel`, {
        method: scope === "batch" ? "DELETE" : "POST",
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        setError(payload.error?.message || "Could not stop training.");
      }
    }
    setConfirmStop(undefined);
    setStopping(false);
    router.refresh();
  }

  /** Re-queues only the files that failed, not the whole batch. */
  async function retryFailed() {
    const failures = batch?.files.filter((file) => file.status === "failed");
    if (!failures?.length) return;
    setSaving(true);
    setError("");
    const response = await fetch(`/api/agents/${agent.id}/sources/retry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceIds: failures.map((file) => file.sourceId),
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (response.ok) {
      setUploadBatch(payload.data?.batchId ?? uploadBatch);
    } else {
      setError(payload.error?.message || "Could not retry those files.");
    }
    setSaving(false);
  }

  useEffect(() => {
    if (!jobId || !jobStatus || !["queued", "running"].includes(jobStatus)) return;
    const timer = window.setInterval(async () => {
      const response = await fetch(`/api/jobs/${jobId}`);
      // As above: a stopped job takes its source, and therefore its own row,
      // with it. Without this the banner keeps its last frame indefinitely.
      if (response.status === 404) {
        window.clearInterval(timer);
        setJob(undefined);
        setJobDetail(undefined);
        setAgent((current) => ({ ...current, status: "ready" }));
        router.refresh();
        return;
      }
      if (!response.ok) return;
      const payload = await response.json() as {
        data: {
          job: Job;
          source: Source;
          workerHealthy: boolean;
        } & JobDetail;
      };
      setJob(payload.data.job);
      setJobDetail({
        outcomes: payload.data.outcomes ?? {},
        problemPages: payload.data.problemPages ?? [],
        recentPages: payload.data.recentPages ?? [],
        worker: payload.data.worker,
        durablePages: payload.data.durablePages,
        secondsSinceProgress: payload.data.secondsSinceProgress,
      });
      setWorkerHealthy(payload.data.workerHealthy);
      setSources((current) => current.map((source) =>
        source.id === payload.data.source.id
          ? { ...source, ...payload.data.source }
          : source,
      ));
      if (payload.data.job.status === "succeeded") {
        setAgent((current) => ({ ...current, status: "ready" }));
        window.clearInterval(timer);
      }
      if (payload.data.job.status === "failed") {
        setAgent((current) => ({ ...current, status: "error" }));
        window.clearInterval(timer);
      }
    }, 1800);
    return () => window.clearInterval(timer);
  }, [jobId, jobStatus, router]);

  async function save() {
    setSaving(true);
    setError("");
    const response = await fetch(`/api/agents/${agent.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: agent.name,
        description: agent.description,
        systemPrompt: agent.systemPrompt,
        welcomeMessage: agent.welcomeMessage,
        fallbackMessage: agent.fallbackMessage,
        primaryColor: agent.primaryColor,
        logoUrl: agent.logoUrl,
        iconUrl: agent.iconUrl,
        widgetPosition: agent.widgetPosition,
        teaserMessages: agent.teaserMessages,
        attentionMessage: agent.attentionMessage,
        suggestedQuestions: agent.suggestedQuestions,
        helpCenterEnabled: agent.helpCenterEnabled,
        helpCenterGreeting: agent.helpCenterGreeting,
        ...(canRemoveBranding ? { showBranding: agent.showBranding } : {}),
        collectFeedback: agent.collectFeedback,
        followUpSuggestions: agent.followUpSuggestions,
        businessHours: agent.businessHours,
        showCitations: agent.showCitations,
        strictMode: agent.strictMode,
        allowedDomains: agent.allowedDomains,
        // Which model answers is ours to run, not a customer setting. The
        // server ignores these from anyone else as well.
        ...(isAdmin
          ? {
              llmBaseUrl: agent.llmBaseUrl,
              ...(apiKeyInput ? { llmApiKey: apiKeyInput } : {}),
              modelProvider: agent.modelProvider,
              modelName: agent.modelName,
            }
          : {}),
        temperature: agent.temperature,
      }),
    });
    if (response.ok) {
      setNotice("Saved");
      window.setTimeout(() => setNotice(""), 1800);
    } else {
      const payload = await response.json();
      setError(payload.error?.message || "Could not save changes.");
    }
    setSaving(false);
  }

  async function addSource(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const response = await fetch(`/api/agents/${agent.id}/sources`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "website",
        url: sourceUrl,
        pageLimit: sourcePageLimit,
      }),
    });
    const payload = await response.json();
    if (response.ok) {
      const source = { ...payload.data.source, documentCount: 0 };
      setSources((current) => [
        source,
        ...current.filter((item) => item.id !== source.id),
      ]);
      setJob(payload.data.job);
      setAgent((current) => ({ ...current, status: "training" }));
      setSourceUrl("");
    } else {
      setError(payload.error?.message || "Could not add the source.");
    }
    setSaving(false);
  }

  async function removeSource(sourceId: string, name: string) {
    // Deleting a source cascades to its documents and chunks, so the agent
    // stops answering from it immediately. There is no undo.
    if (
      (await ask({
        title: `Remove "${name}"?`,
        body: (
          <>
            This deletes everything indexed from it, so the agent stops
            answering from those pages immediately. It cannot be undone.
          </>
        ),
        confirmLabel: "Remove",
        danger: true,
      })) === null
    ) {
      return;
    }
    setError("");
    setRemovingSourceId(sourceId);
    try {
      const response = await fetch(
        `/api/agents/${agent.id}/sources/${sourceId}`,
        { method: "DELETE" },
      );
      if (!response.ok && response.status !== 204) {
        const payload = await response.json().catch(() => null);
        setError(payload?.error?.message || "Could not remove the source.");
        return;
      }
      setSources((current) => current.filter((item) => item.id !== sourceId));
    } finally {
      setRemovingSourceId("");
    }
  }

  async function syncSource(sourceId: string) {
    setError("");
    const response = await fetch(
      `/api/agents/${agent.id}/sources/${sourceId}`,
      { method: "POST" },
    );
    const payload = await response.json();
    if (!response.ok) {
      setError(payload.error?.message || "Could not sync the source.");
      return;
    }
    setJob(payload.data);
    setAgent((current) => ({ ...current, status: "training" }));
    setSources((current) =>
      current.map((source) =>
        source.id === sourceId ? { ...source, status: "pending" } : source,
      ),
    );
  }

  async function addText(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const response = await fetch(`/api/agents/${agent.id}/sources/text`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: textName, content: textContent }),
    });
    const payload = await response.json();
    if (response.ok) {
      setSources((current) => [
        {
          ...payload.data.source,
          rootUrl: null,
          errorMessage: null,
          documentCount: payload.data.documentCount ?? 1,
        },
        ...current,
      ]);
      setAgent((current) => ({ ...current, status: "ready" }));
      setTextName("");
      setTextContent("");
      setTextOpen(false);
    } else {
      setError(payload.error?.message || "Could not add the text source.");
    }
    setSaving(false);
  }

  /**
   * Names this agent already has, so replacing one is a decision rather than
   * something discovered afterwards.
   */
  async function conflictingNames(files: File[]) {
    try {
      const response = await fetch(
        `/api/agents/${agent.id}/sources/file/preflight`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            fileNames: files.map((file) => file.name.slice(0, 180)),
          }),
        },
      );
      if (!response.ok) return [];
      const payload = await response.json();
      return (payload.data?.conflicts ?? []).map(
        (item: { name: string }) => item.name,
      ) as string[];
    } catch {
      // A failed check must not block the upload; the worker still replaces
      // by name, the operator simply was not asked first.
      return [];
    }
  }

  async function uploadFiles(files: File[]) {
    if (!files.length) return;
    setError("");
    const conflicts = await conflictingNames(files);
    if (conflicts.length) {
      setPendingUpload({ files, conflicts });
      return;
    }
    await sendUpload(files);
  }

  /**
   * Uploads one file per request, all sharing a batch id.
   *
   * Next buffers the whole request body in memory before the route sees it, so
   * sending a batch as one request makes that buffer scale with how many files
   * were selected. One at a time keeps it at the size of the largest file, and
   * the first file starts indexing while the rest are still uploading.
   */
  async function sendUpload(files: File[]) {
    setSaving(true);
    setError("");
    const batchId = crypto.randomUUID();
    let queued = 0;
    for (const file of files) {
      const form = new FormData();
      form.append("files", file);
      form.append("batchId", batchId);
      const response = await fetch(`/api/agents/${agent.id}/sources/file`, {
        method: "POST",
        body: form,
      });
      const payload = await response.json().catch(() => ({}));
      if (response.ok) {
        queued += 1;
        // Shown as soon as the first file lands, so a long batch is visibly
        // progressing rather than sitting behind a spinner.
        setUploadBatch(batchId);
        setAgent((current) => ({ ...current, status: "training" }));
      } else {
        setError(
          payload.error?.message ||
            `Could not upload ${file.name}.`,
        );
      }
    }
    if (queued) router.refresh();
    setSaving(false);
  }

  async function addPinned(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const response = await fetch(`/api/agents/${agent.id}/pinned`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: pinnedQuestion.slice(0, 80),
        questions: pinnedQuestion
          .split(/\n/)
          .map((item) => item.trim())
          .filter(Boolean),
        answer: pinnedAnswer,
      }),
    });
    const payload = await response.json();
    if (response.ok) {
      setPinned((current) => [payload.data, ...current]);
      setPinnedQuestion("");
      setPinnedAnswer("");
      setPinnedOpen(false);
    } else {
      setError(payload.error?.message || "Could not pin the answer.");
    }
    setSaving(false);
  }

  async function deleteAgent() {
    setDeleting(true);
    setError("");
    try {
      const response = await fetch(`/api/agents/${agent.id}`, {
        method: "DELETE",
      });
      if (!response.ok && response.status !== 204) {
        const payload = await response.json().catch(() => null);
        setError(payload?.error?.message || "Could not delete the agent.");
        return;
      }
      // refresh() as well as push(): the agent list is a server component and
      // would otherwise render the deleted agent from cache.
      router.push("/dashboard/agents");
      router.refresh();
    } catch {
      setError("Could not delete the agent.");
    } finally {
      setDeleting(false);
    }
  }

  /**
   * Removing a pinned answer, which used to happen on a single click.
   *
   * It is a small deletion and still an irreversible one: a pinned answer is
   * text somebody wrote and tuned, there is no undo, and the control is a bin
   * icon sitting at the end of a row full of other rows. Everything else
   * destructive in this application asks first, and this was the exception
   * nobody had noticed.
   *
   * It shows the use count, because that is the fact that changes the answer.
   * Deleting one that has answered two hundred questions is a different act
   * from deleting one that has never fired.
   */
  async function removePinned(pinnedId: string) {
    const entry = pinned.find((item) => item.id === pinnedId);
    const ok = await ask({
      title: `Delete "${entry?.title ?? "this pinned answer"}"?`,
      body: (
        <>
          The agent will stop giving this exact answer and will fall back to
          whatever it can find in the indexed pages.
          {entry && entry.useCount > 0 ? (
            <>
              {" "}
              It has been used <b>{entry.useCount.toLocaleString()}</b>{" "}
              {entry.useCount === 1 ? "time" : "times"}.
            </>
          ) : null}{" "}
          This cannot be undone.
        </>
      ),
      confirmLabel: "Delete",
      danger: true,
    });
    if (ok === null) return;

    const response = await fetch(
      `/api/agents/${agent.id}/pinned/${pinnedId}`,
      { method: "DELETE" },
    );
    if (response.ok) {
      setPinned((current) => current.filter((item) => item.id !== pinnedId));
      return;
    }
    setError("Could not delete that pinned answer.");
  }

  function patch<K extends keyof Agent>(key: K, value: Agent[K]) {
    setAgent((current) => ({ ...current, [key]: value }));
  }

  /**
   * Resolved on the server and passed in, not read from `window`.
   *
   * It used to be `typeof window === "undefined" ? "" : window.location.origin`,
   * which is a hydration mismatch by construction: the server renders the
   * snippet with an empty origin and the browser renders it with a real one, so
   * React discards the tree and re-renders it. Worse for the person reading the
   * page, the first paint shows `<script src="/embed.js" ...>` - a snippet that
   * is wrong if pasted, and this is a block of text whose entire purpose is
   * being copied.
   *
   * `publicOrigin()` is what every other outward-facing URL already uses, so
   * the snippet now agrees with the loader it points at.
   */
  const embedCode = `<script src="${origin}/embed.js" data-agent-id="${agent.id}" async></script>`;
  const jobSource = job
    ? sources.find((source) => source.id === job.sourceId)
    : undefined;
  const uploadJob = jobSource ? jobSource.type !== "website" : false;
  const readPhase = uploadJob ? READ_PHASE.file : READ_PHASE.website;
  const shownStatus = agentDisplayStatus(agent.status, {
    awaitingReview: job?.status === "awaiting_review",
  });
  // "page 12 of 340" reads correctly for a PDF and wrongly for a workbook.
  const uploadUnit = /\.(?:xlsx|xlsm|xls|csv)$/i.test(jobSource?.name ?? "")
    ? "rows"
    : "pages";
  // An upload knows exactly how many pages or rows it holds, so there is no
  // page limit to clamp against the way a crawl has.
  const crawlTarget = uploadJob
    ? (job?.pagesDiscovered ?? 0)
    : job?.pagesDiscovered
      ? Math.min(job.pagesDiscovered, jobSource?.pageLimit ?? job.pagesDiscovered)
      : jobSource?.pageLimit;
  const processedTowardTarget =
    job && crawlTarget
      ? Math.min(job.pagesProcessed, crawlTarget)
      : (job?.pagesProcessed ?? 0);
  // Must match CRAWL_PROGRESS_CEILING in process-job.ts. The crawl owns the
  // first stretch of the bar and embedding owns the rest, so a client estimate
  // that runs past this would jump backwards when the server reports the real
  // value for the next phase.
  const crawlProgressCeiling = 60;
  const visibleProgress =
    job?.status === "running" &&
    !uploadJob &&
    crawlTarget &&
    job.phase === "crawling"
      ? Math.max(
          job.progress,
          Math.min(
            crawlProgressCeiling,
            Math.round(
              (processedTowardTarget / crawlTarget) * crawlProgressCeiling,
            ),
          ),
        )
      : (job?.progress ?? 0);

  // Why a resumed run re-reads pages it has already read.
  //
  // Fetching and embedding cost wildly different amounts. Fetching a page is
  // a sub-second HTTP request; embedding it is a model call per chunk and is
  // where nearly all the wall-clock time goes. A resumed run keeps no store of
  // raw HTML, so it does read every page again - but it compares each one
  // against what is saved and re-embeds only what actually changed. Without
  // saying so, the page counter restarting at 1 reads as all the work lost.
  const savedPages = jobDetail?.durablePages ?? 0;
  const reuseNote = savedPages
    ? `${savedPages.toLocaleString()} ${savedPages === 1 ? "page is" : "pages are"} already learned and saved. Reading pages again is quick; learning them is the slow part, and anything unchanged is reused rather than learned twice.`
    : "Pages are saved as they finish, so stopping keeps whatever is already done.";

  return (
    <>
      {dialog}
      <div className="studio-heading">
        {/* The only route back to the list was the sidebar, which does not say
            it is a way out of this agent, or the browser's back button, which
            is not part of the application. A named link costs one row and
            removes the question. */}
        <Link className="studio-back" href="/dashboard/agents">
          <ArrowLeft size={15} />
          All agents
        </Link>
        <div className="studio-agent-identity">
          <span style={{ background: agent.primaryColor }}>
            {agent.logoUrl || agent.iconUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img alt="" src={agent.logoUrl || agent.iconUrl || ""} />
            ) : <Bot size={19} />}
          </span>
          <div>
            <small>Agent</small>
            <h1>{agent.name}</h1>
          </div>
          {/* Says what is actually happening. A crawl waiting for its pages to
              be approved is stored as "training" because there is no other
              status for it, and reading "training" about something that is
              waiting for you is how a queue looks stuck. */}
          <i className={`status-pill status-${shownStatus.tone}`}>
            {shownStatus.label}
          </i>
        </div>
        <div className="studio-actions">
          {error && <span className="inline-error">{error}</span>}
          {notice && <span className="save-notice"><Check size={12} /> {notice}</span>}
          <Link href={`/widget/${agent.id}?token=${encodeURIComponent(previewToken)}`} target="_blank" className="app-secondary-button">
            Preview <ExternalLink size={13} />
          </Link>
          <button className="app-primary-button" disabled={saving} onClick={save}>
            {saving ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />}
            Save
          </button>
        </div>
      </div>

      <nav className="studio-tabs">
        {tabs.map(([id, label, Icon]) => (
          <button
            className={tab === id ? "active" : ""}
            key={id}
            onClick={() => setTab(id)}
            type="button"
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </nav>

      {pendingUpload ? (
        <div className="training-banner training-confirm">
          <span><TriangleAlert size={17} /></span>
          <div>
            <b>
              Replace {pendingUpload.conflicts.length} existing file
              {pendingUpload.conflicts.length === 1 ? "" : "s"}?
            </b>
            <small>
              {pendingUpload.conflicts.slice(0, 4).join(", ")}
              {pendingUpload.conflicts.length > 4
                ? ` and ${pendingUpload.conflicts.length - 4} more`
                : ""}
              {" "}already indexed for this agent. Uploading again replaces
              everything they contributed with the new contents. The current
              answers stay live until the new version finishes.
            </small>
          </div>
          <button
            className="app-secondary-button"
            onClick={() => setPendingUpload(undefined)}
            type="button"
          >
            Cancel
          </button>
          <button
            className="app-primary-button"
            onClick={() => {
              const files = pendingUpload.files;
              setPendingUpload(undefined);
              void sendUpload(files);
            }}
            type="button"
          >
            Replace
          </button>
        </div>
      ) : null}
      {confirmStop ? (
        <div className="training-banner training-confirm">
          <span><TriangleAlert size={17} /></span>
          <div>
            <b>Stop training?</b>
            <small>
              Nothing indexed so far is kept. Training writes its results only
              at the very end, so stopping now discards this entire run rather
              than leaving the agent with half a source.
              {sources.length
                ? " Anything indexed before this run stays exactly as it is."
                : ""}
            </small>
          </div>
          <button
            className="app-secondary-button"
            disabled={stopping}
            onClick={() => setConfirmStop(undefined)}
            type="button"
          >
            Keep training
          </button>
          <button
            className="app-danger-button"
            disabled={stopping}
            onClick={() => void stopTraining(confirmStop)}
            type="button"
          >
            {stopping ? "Stopping…" : "Stop and discard"}
          </button>
        </div>
      ) : null}
      {batch ? (
        <div className="upload-batch">
          <div className="upload-batch-head">
            <b>
              {batch.active
                ? `Indexing ${batch.finished + 1} of ${batch.total} file${batch.total === 1 ? "" : "s"}`
                : `${batch.total - batch.failed - batch.cancelled} of ${batch.total} file${batch.total === 1 ? "" : "s"} indexed`}
            </b>
            <div className="training-progress">
              <i style={{ width: `${Math.max(4, batch.progress)}%` }} />
            </div>
            <strong>{batch.progress}%</strong>
            {batch.active ? (
              <button
                className="app-secondary-button"
                onClick={() => setConfirmStop("batch")}
                type="button"
              >
                <CircleStop size={13} /> Stop
              </button>
            ) : batch.failed ? (
              <button
                className="app-secondary-button"
                disabled={saving}
                onClick={() => void retryFailed()}
                type="button"
              >
                Retry {batch.failed} failed
              </button>
            ) : (
              <button
                className="app-secondary-button"
                onClick={() => {
                  setBatch(undefined);
                  setUploadBatch(undefined);
                }}
                type="button"
              >
                Dismiss
              </button>
            )}
          </div>
          <div className="upload-batch-files">
            {batch.files.map((file) => (
              <article key={file.id}>
                <i className={`crawl-outcome is-${
                  file.status === "succeeded"
                    ? "indexed"
                    : file.status === "failed"
                      ? "failed"
                      : file.status === "cancelled"
                        ? "thin"
                        : "unchanged"
                }`} />
                <span>
                  <em>{file.name}</em>
                  <small>
                    {file.status === "succeeded"
                      ? `${file.chunksIndexed.toLocaleString()} searchable passages${file.pagesSkipped ? ` · ${file.pagesSkipped} duplicate skipped` : ""}`
                      : file.status === "failed"
                        ? file.errorMessage || "Could not be indexed."
                        : file.status === "cancelled"
                          ? "Stopped before indexing."
                          : file.stopping
                            ? "Stopping…"
                            : `${PHASE_LABEL[file.phase]}${file.pagesDiscovered ? ` · ${file.pagesProcessed} of ${file.pagesDiscovered}` : ""}`}
                  </small>
                </span>
                <strong>
                  {["succeeded", "failed", "cancelled"].includes(file.status)
                    ? ""
                    : `${file.progress}%`}
                </strong>
              </article>
            ))}
          </div>
        </div>
      ) : null}
      {job?.status === "awaiting_review" ? (
        <div className="training-banner training-review">
          <span><ListTree size={17} /></span>
          <div>
            <b>
              {job.pagesDiscovered.toLocaleString()} pages found. Waiting for
              you.
            </b>
            <small>
              Nothing has been fetched or indexed yet. Review the list, remove
              anything you do not want, add pages discovery could not find, then
              start indexing.
            </small>
          </div>
          <button
            className="app-primary-button"
            onClick={() => {
              const match = sources.find((item) => item.id === job.sourceId);
              if (match) setPagesFor(match);
            }}
            type="button"
          >
            Review pages
          </button>
        </div>
      ) : null}
      {job && ["queued", "running"].includes(job.status) && (
        <div className="training-banner has-stop">
          <span><LoaderCircle className="spin" size={17} /></span>
          <div>
            <b>
              {job.status === "queued" && workerHealthy === false
                ? "Worker is offline"
                : PHASE_LABEL[job.phase] ?? "Training your agent"}
            </b>
            <small>
              {job.status === "queued" && workerHealthy === false
                ? savedPages
                  ? `No worker is running, so this is paused, not lost. ${reuseNote}`
                  : "Start the worker to begin discovering pages."
                : job.phase === "embedding"
                  ? uploadJob
                    ? `${job.pagesEmbedded.toLocaleString()} of ${job.pagesDiscovered.toLocaleString()} ${uploadUnit} embedded${job.pagesSkipped ? ` · ${job.pagesSkipped.toLocaleString()} duplicate` : ""}`
                    : `${job.pagesEmbedded.toLocaleString()} embedded · ${job.pagesSkipped.toLocaleString()} unchanged and reused of ${job.pagesProcessed.toLocaleString()} pages`
                  : job.phase === "indexing"
                    ? "Replacing the search index"
                    : job.phase === "parsing"
                      ? job.pagesDiscovered
                        ? `Reading ${uploadUnit} ${job.pagesProcessed.toLocaleString()} of ${job.pagesDiscovered.toLocaleString()}`
                        : "Opening the file"
                      : job.pagesDiscovered
                        ? `${processedTowardTarget} of ${crawlTarget} pages ${savedPages ? "read again" : "read"} · ${job.pagesDiscovered.toLocaleString()} URLs discovered`
                        : "Preparing page discovery"}
            </small>
          </div>
          <div className="training-progress"><i style={{ width: `${Math.max(4, visibleProgress)}%` }} /></div>
          <strong>{visibleProgress}%</strong>
          <button
            className="app-secondary-button"
            disabled={stopping || Boolean(job.cancelRequestedAt)}
            onClick={() => setConfirmStop("job")}
            type="button"
          >
            <CircleStop size={13} />{" "}
            {job.cancelRequestedAt ? "Stopping…" : "Stop"}
          </button>
        </div>
      )}
      {/* Scoped to Knowledge, which is the tab it describes.
          It used to sit above the tab content and therefore appeared on all
          five, so Playground, Behaviour, Appearance and Deploy each opened
          underneath a block of crawl statistics that had nothing to do with
          them - and which, once a sync had finished, was not even current news.
          Live progress is still visible everywhere through the status pill and
          the training banner. */}
      {tab === "knowledge" && job && jobDetail ? (
        <div className="crawl-detail">
          <div className="crawl-phases">
            {([readPhase, "embedding", "indexing"] as const).map((phase) => {
              const order = ["queued", readPhase, "embedding", "indexing", "done"];
              const current = order.indexOf(job.phase);
              const mine = order.indexOf(phase);
              const state =
                job.status === "failed" && current === mine
                  ? "failed"
                  : current > mine
                    ? "done"
                    : current === mine
                      ? "active"
                      : "waiting";
              return (
                <span className={`crawl-phase is-${state}`} key={phase}>
                  {state === "done" ? <Check size={13} /> : null}
                  {state === "done"
                    ? PHASE_DONE_LABEL[phase]
                    : PHASE_LABEL[phase]}
                </span>
              );
            })}
          </div>
          {jobDetail.worker && ["queued", "running"].includes(job.status) ? (
            <div
              className={`worker-status ${
                jobDetail.worker.holdsThisJob ? "is-working" : "is-orphaned"
              }`}
            >
              <b>
                {jobDetail.worker.holdsThisJob
                  ? "Worker is on this job"
                  : jobDetail.worker.secondsSinceHeartbeat === null
                    ? "No worker is running"
                    : jobDetail.worker.reclaimInSeconds
                      ? `Handing this over in ${jobDetail.worker.reclaimInSeconds}s`
                      : "Waiting to be picked up again"}
              </b>
              <span>
                {jobDetail.worker.id ? (
                  <i>{jobDetail.worker.id}</i>
                ) : null}
                {jobDetail.worker.secondsSinceHeartbeat !== null ? (
                  <em>
                    heartbeat {jobDetail.worker.secondsSinceHeartbeat}s ago
                  </em>
                ) : null}
                {jobDetail.worker.memoryMb ? (
                  <em>{jobDetail.worker.memoryMb} MB in use</em>
                ) : null}
                {jobDetail.secondsSinceProgress !== undefined ? (
                  <em>moved {jobDetail.secondsSinceProgress}s ago</em>
                ) : null}
              </span>
              <small>
                {jobDetail.worker.holdsThisJob
                  ? reuseNote
                  : /* The holder died. The job survives; recovery reclaims it. */
                    `The worker running this stopped, so nothing is moving right now. ${
                      jobDetail.worker.reclaimInSeconds
                        ? `Another takes it over in about ${jobDetail.worker.reclaimInSeconds} seconds.`
                        : "Another is taking it over now."
                    } ${reuseNote}`}
              </small>
            </div>
          ) : null}
          <div className="crawl-counts">
            {[
              ["Indexed", jobDetail.outcomes.indexed ?? 0],
              ["Unchanged", jobDetail.outcomes.unchanged ?? 0],
              ["Duplicate", jobDetail.outcomes.duplicate ?? 0],
              ["Redirected", jobDetail.outcomes.redirected ?? 0],
              ["Too thin", jobDetail.outcomes.thin ?? 0],
              ["Failed", jobDetail.outcomes.failed ?? 0],
            ].map(([label, value]) => (
              <span key={String(label)}>
                <b>{Number(value).toLocaleString()}</b>
                <small>{label}</small>
              </span>
            ))}
          </div>
          {(() => {
            // Reconciliation. The counters and the outcome table measure
            // different things - URLs tried versus distinct pages that
            // resulted - and showing them side by side without saying so is
            // what makes a healthy crawl look like it lost pages.
            // "discovered" and "suggested" rows only say a URL exists: the
            // first are waiting for review, the second were spotted mid-crawl
            // for next time. Counting them showed "26 found · 35 accounted
            // for" on a crawl that had read exactly 26 pages.
            const accounted = Object.entries(jobDetail.outcomes).reduce(
              (total: number, [outcome, value]) =>
                outcome === "discovered" || outcome === "suggested"
                  ? total
                  : total + (value ?? 0),
              0,
            );
            // A re-sync's discovery count includes the links the previous run
            // suggested, which this run did not read either; left in, they
            // showed as "9 not reached" on a sync that read every page.
            const suggested = jobDetail.outcomes.suggested ?? 0;
            const found =
              job.pagesDiscovered - suggested >= accounted
                ? job.pagesDiscovered - suggested
                : job.pagesDiscovered;
            if (!found || job.status === "awaiting_review") return null;
            const pending = found - accounted;
            return (
              <p className="crawl-reconcile">
                <b>{found.toLocaleString()}</b> URLs found ·{" "}
                <b>{accounted.toLocaleString()}</b> accounted for
                {pending > 0 ? (
                  <>
                    {" "}·{" "}
                    <em>
                      {pending.toLocaleString()}{" "}
                      {["queued", "running"].includes(job.status)
                        ? "still being read"
                        : "not reached"}
                    </em>
                  </>
                ) : null}
                {job.chunksIndexed ? (
                  <> · <b>{job.chunksIndexed.toLocaleString()}</b> searchable passages</>
                ) : null}
              </p>
            );
          })()}
          {jobDetail.problemPages.length ? (
            <details className="crawl-problems">
              <summary>
                {jobDetail.problemPages.length} page
                {jobDetail.problemPages.length === 1 ? "" : "s"} need attention
              </summary>
              <div>
                {jobDetail.problemPages.map((page) => (
                  <article key={page.url}>
                    <i className={`crawl-outcome is-${page.outcome}`}>{page.outcome}</i>
                    <span>
                      <a href={page.url} rel="noreferrer" target="_blank">{page.url}</a>
                      <small>{page.reason}</small>
                    </span>
                  </article>
                ))}
              </div>
            </details>
          ) : null}
          {job.status === "running" && jobDetail.recentPages.length ? (
            <div className="crawl-recent">
              <b>
                {job.phase === "crawling" ? "Now fetching" : "Last handled"}
              </b>
              {jobDetail.recentPages.slice(0, 6).map((page) => (
                <span key={page.url} title={`${page.outcome} · ${page.url}`}>
                  <i className={`crawl-outcome is-${page.outcome}`} />
                  <em>{page.title || page.url}</em>
                  <small>{page.url}</small>
                </span>
              ))}
            </div>
          ) : null}
          {job.status === "succeeded" ? (
            <p className="crawl-summary">
              Sync complete ·{" "}
              {(jobDetail.outcomes.indexed ?? 0).toLocaleString()} pages indexed
              {jobDetail.outcomes.unchanged
                ? `, ${jobDetail.outcomes.unchanged.toLocaleString()} unchanged and reused`
                : ""}
              {job.chunksIndexed
                ? ` · ${job.chunksIndexed.toLocaleString()} searchable passages`
                : ""}
              .
            </p>
          ) : null}
        </div>
      ) : null}
      {job?.status === "partial" && (
        // Distinct from failure. Something was indexed; not everything was, and
        // the operator is the one who decides whether that is good enough.
        <div className="training-banner training-partial">
          <AlertTriangle size={18} />
          <div>
            <b>
              Trained on part of this source
              {job.pagesProcessed
                ? ` — ${job.pagesProcessed.toLocaleString()} page${job.pagesProcessed === 1 ? "" : "s"} indexed`
                : ""}
            </b>
            <small>
              {job.errorMessage ||
                "The site stopped responding before every page was reached."}
            </small>
          </div>
          <button
            className="app-secondary-button"
            disabled={saving}
            onClick={() => void syncSource(job.sourceId)}
            type="button"
          >
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      )}
      {job?.status === "failed" && (
        <div className="training-banner training-error">
          <AlertTriangle size={18} />
          <div>
            <b>Training failed while {(PHASE_LABEL[job.phase] ?? "running").toLowerCase()}</b>
            <small>{job.errorMessage || "Review the URL and worker logs, then retry."}</small>
          </div>
        </div>
      )}

      {tab === "knowledge" && (
        <div className="studio-columns">
          <section className="settings-panel">
            <div className="panel-heading">
              <div><h2>Knowledge sources</h2><p>Everything your agent is allowed to know.</p></div>
              <span>{sources.length} connected</span>
            </div>
            <form className="inline-source-form" onSubmit={addSource}>
              <Globe2 size={17} />
              <input
                onChange={(event) => setSourceUrl(event.target.value)}
                placeholder="docs.example.com"
                required
                type="text"
                inputMode="url"
                autoCapitalize="none"
                spellCheck={false}
                value={sourceUrl}
              />
              <select
                aria-label="Maximum pages"
                onChange={(event) =>
                  setSourcePageLimit(Number(event.target.value))
                }
                value={sourcePageLimit}
              >
                {/* The same choices as the agent creation form, from the same
                    helper. This offered 100 and 500 only, and hid the whole-site
                    option behind an `isAdmin` check that duplicated a limit
                    already applied - so an ordinary customer could pick their
                    full allowance when creating an agent and not when adding a
                    source to it, which is the screen they use far more. */}
                {pageLimitOptions(crawlLimit).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button disabled={saving}><Plus size={14} /> Add website</button>
            </form>
            <div className="knowledge-tools">
              <label title="Upload PDF, Excel, CSV, TXT, Markdown, JSON, or HTML files">
                <FileText size={13} /> Upload files
                <input
                  accept=".pdf,.xlsx,.xlsm,.xls,.txt,.md,.markdown,.csv,.json,.html,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/plain,text/markdown,text/csv,application/json,text/html"
                  disabled={saving}
                  multiple
                  onChange={(event) => {
                    const chosen = [...(event.target.files ?? [])];
                    event.target.value = "";
                    void uploadFiles(chosen);
                  }}
                  type="file"
                />
              </label>
              <button onClick={() => setTextOpen((value) => !value)} type="button">
                <FileText size={13} /> Paste text
              </button>
              <button onClick={() => setPinnedOpen((value) => !value)} type="button">
                <Pin size={13} /> Pin an answer
              </button>
            </div>
            <small className="knowledge-limit-note">
              {/* The accepted formats were only ever declared in the file
                  picker's `accept` filter, so anyone who did not open the
                  dialog had no way to know what could be uploaded. */}
              Accepts PDF, Excel, CSV, TXT, Markdown, JSON, and HTML, up to{" "}
              {fileLimitLabel}. Your plan crawls up to{" "}
              {crawlLimit.toLocaleString()} pages per website; pick the limit
              next to the URL.
            </small>
            {textOpen && (
              <form className="knowledge-inline-editor" onSubmit={addText}>
                <label className="field"><span>Source name</span><input onChange={(event) => setTextName(event.target.value)} placeholder="Product overview" required value={textName} /></label>
                <label className="field"><span>Content</span><textarea minLength={80} onChange={(event) => setTextContent(event.target.value)} placeholder="Paste policies, documentation, or any verified text…" required rows={6} value={textContent} /></label>
                <div><button className="app-secondary-button" onClick={() => setTextOpen(false)} type="button">Cancel</button><button className="app-primary-button" disabled={saving}>Index text</button></div>
              </form>
            )}
            {pinnedOpen && (
              <form className="knowledge-inline-editor" onSubmit={addPinned}>
                <label className="field"><span>Questions (one variation per line)</span><textarea onChange={(event) => setPinnedQuestion(event.target.value)} placeholder={"What is your refund policy?\nCan I get a refund?"} required rows={3} value={pinnedQuestion} /></label>
                <label className="field"><span>Exact answer</span><textarea onChange={(event) => setPinnedAnswer(event.target.value)} placeholder="The approved answer visitors should receive…" required rows={4} value={pinnedAnswer} /></label>
                <div><button className="app-secondary-button" onClick={() => setPinnedOpen(false)} type="button">Cancel</button><button className="app-primary-button" disabled={saving}>Pin answer</button></div>
              </form>
            )}
            <div className="source-table">
              {sources.length ? sources.map((source) => (
                <article key={source.id}>
                  <span className="source-icon">{source.rootUrl ? <Globe2 size={17} /> : <FileText size={17} />}</span>
                  <div>
                    <b>{source.name}</b>
                    {source.rootUrl ? (
                      <a href={source.rootUrl} rel="noreferrer" target="_blank">
                        {source.rootUrl}
                      </a>
                    ) : <small>Pasted text</small>}
                  </div>
                  <span>
                    <b>{source.documentCount}</b>
                    {/* A crawl stops the moment it reaches its ceiling, so a
                        source sitting exactly on the limit has almost certainly
                        been truncated and the rest of the site is missing. */}
                    {source.rootUrl && source.documentCount >= source.pageLimit ? (
                      <small
                        className="source-truncated"
                        title={`This crawl stopped at its ${source.pageLimit.toLocaleString()}-page limit. Raise the limit and sync again to index the rest of the site.`}
                      >
                        pages · limit reached
                      </small>
                    ) : (
                      <small>pages</small>
                    )}
                  </span>
                  <i className={`status-pill status-${source.status}`}>
                    {source.status}
                  </i>
                  <span className="source-actions">
                    {source.rootUrl ? (
                      <button
                        aria-label={`View the pages in ${source.name}`}
                        onClick={() => setPagesFor(source)}
                        title="See every page this source holds, and choose which ones to crawl"
                        type="button"
                      >
                        <ListTree size={14} />
                      </button>
                    ) : null}
                    {source.rootUrl ? (
                      <button
                        aria-label={`Recrawl ${source.name} and retrain`}
                        onClick={() => syncSource(source.id)}
                        title="Recrawl this website and retrain the agent on anything that changed"
                        type="button"
                      >
                        <RefreshCw size={14} />
                      </button>
                    ) : null}
                    <button
                      aria-label={`Remove ${source.name}`}
                      className="source-remove"
                      title="Delete this source and everything indexed from it"
                      disabled={removingSourceId === source.id}
                      onClick={() => void removeSource(source.id, source.name)}
                      type="button"
                    >
                      <Trash2 size={14} />
                    </button>
                  </span>
                </article>
              )) : (
                <div className="table-empty"><FileText size={23} /><b>No sources connected</b><span>Add a website above to start training.</span></div>
              )}
            </div>
            {pinned.length > 0 && (
              <div className="pinned-list">
                <span>Pinned answers</span>
                {pinned.map((item) => (
                  <article key={item.id}>
                    <Pin size={14} />
                    <div><b>{item.title}</b><small>{item.answer}</small></div>
                    <em>{item.useCount} uses</em>
                    <button aria-label="Delete pinned answer" onClick={() => removePinned(item.id)} title="Delete this pinned answer" type="button"><Trash2 size={13} /></button>
                  </article>
                ))}
              </div>
            )}
          </section>
          <aside className="knowledge-summary">
            <span><DatabaseZap size={17} /></span>
            <h3>How your chatbot learns</h3>
            <p>
              Every page is read, split into short passages, and searched both
              by meaning and by exact words, so visitors find answers however
              they phrase the question.
            </p>
            <ul>
              <li><CheckCircle2 size={13} /> Citations remain linked to their page</li>
              <li><CheckCircle2 size={13} /> Duplicate content is discarded</li>
              <li><CheckCircle2 size={13} /> Low-confidence answers fall back</li>
            </ul>
          </aside>
        </div>
      )}

      {tab === "playground" && (
        <div className="playground-layout">
          <section>
            <span className="page-eyebrow">Live test</span>
            <h2>Ask your knowledge base anything.</h2>
            <p>
              This uses the same public chat endpoint as the widget. Inspect the
              source cards under every grounded response.
            </p>
            {/* The agent's own starter questions, and they send.
                These were three hard-coded strings - "What does this company
                offer?", "How can I contact support?", "What is your refund
                policy?" - in buttons with no handler. So the panel advertised
                questions this agent had never been set up to answer, and
                clicking one did nothing at all. They now come from the same
                field the widget reads, which is the point of a live test: it
                should exercise what a visitor will actually be offered.

                Hidden entirely when none are configured, rather than falling
                back to invented ones. */}
            {agent.suggestedQuestions.length ? (
              <div className="playground-tips">
                <b>Try asking</b>
                {agent.suggestedQuestions.map((item) => (
                  <button
                    key={item}
                    onClick={() =>
                      setAskRequest({ question: item, nonce: Date.now() })
                    }
                    type="button"
                  >
                    {item}
                  </button>
                ))}
              </div>
            ) : (
              <p className="playground-tips-empty">
                No starter questions yet. Add some under{" "}
                <b>Appearance</b> and they will appear here and in the widget.
              </p>
            )}
          </section>
          <ChatPanel
            agentId={agent.id}
            askRequest={askRequest}
            collectFeedback={agent.collectFeedback}
            embedToken={previewToken}
            iconUrl={agent.iconUrl}
            helpCenterEnabled={agent.helpCenterEnabled}
            helpCenterGreeting={agent.helpCenterGreeting}
            logoUrl={agent.logoUrl}
            name={agent.name}
            primaryColor={agent.primaryColor}
            showBranding={agent.showBranding}
            suggestedQuestions={agent.suggestedQuestions}
            welcomeMessage={agent.welcomeMessage}
          />
        </div>
      )}

      {tab === "behavior" && (
        <div className="settings-layout">
          <section className="settings-panel">
            <div className="panel-heading"><div><h2>Instructions</h2><p>Control voice, boundaries, and response behavior.</p></div><Settings2 size={18} /></div>
            <label className="field">
              <span>System prompt</span>
              <textarea rows={8} value={agent.systemPrompt} onChange={(event) => patch("systemPrompt", event.target.value)} />
              <small>Whatever these say, your chatbot only answers from your own content.</small>
            </label>
            <div className="two-fields">
              <label className="field"><span>Welcome message</span><textarea rows={3} value={agent.welcomeMessage} onChange={(event) => patch("welcomeMessage", event.target.value)} /></label>
              <label className="field"><span>Fallback message</span><textarea rows={3} value={agent.fallbackMessage} onChange={(event) => patch("fallbackMessage", event.target.value)} /></label>
            </div>
          </section>
          <aside className="settings-panel compact-settings">
            <h3>Answer safeguards</h3>
            <Toggle label="Strict grounded mode" detail="Refuse when evidence is weak." value={agent.strictMode} onChange={(value) => patch("strictMode", value)} />
            <Toggle label="Show citations" detail="Link answers to original pages." value={agent.showCitations} onChange={(value) => patch("showCitations", value)} />
            <Toggle label="Collect feedback" detail="Ask visitors if answers helped." value={agent.collectFeedback} onChange={(value) => patch("collectFeedback", value)} />
            <Toggle label="Suggest follow-up questions" detail="Offer related questions after each answer." value={agent.followUpSuggestions} onChange={(value) => patch("followUpSuggestions", value)} />
            <BusinessHoursEditor
              onChange={(next) =>
                patch(
                  "businessHours",
                  next ? normaliseBusinessHours(next) : null,
                )
              }
              value={agent.businessHours}
            />
            {isAdmin ? (
            <>
            <h3 className="settings-subhead">AI model <small>(administrators only)</small></h3>
            <label className="field">
              <span>Answer engine</span>
              <select value={agent.modelProvider} onChange={(event) => patch("modelProvider", event.target.value)}>
                <option value="extractive">Extractive (zero setup)</option>
                <option value="ollama">Ollama Cloud (grounded generation)</option>
              </select>
            </label>
            {agent.modelProvider === "ollama" && (
              <>
                <label className="field">
                  <span>Model</span>
                  <datalist id="agent-model-list">
                    {platformModels.models.map((model) => (
                      <option key={model} value={model} />
                    ))}
                  </datalist>
                  <input
                    autoCapitalize="none"
                    list="agent-model-list"
                    onChange={(event) => patch("modelName", event.target.value.trim() || null)}
                    placeholder={`Platform default${platformModels.main ? ` (${platformModels.main})` : ""}`}
                    spellCheck={false}
                    value={agent.modelName || ""}
                  />
                  <small>
                    Leave empty to follow the main model set in Admin, AI models.
                    Pick one to give this chatbot its own model; the platform
                    models stay behind it as backup.
                  </small>
                </label>
                <label className="field">
                  <span>Your own endpoint (optional)</span>
                  <input
                    onChange={(event) => patch("llmBaseUrl", event.target.value || null)}
                    placeholder="https://api.groq.com/openai/v1"
                    value={agent.llmBaseUrl || ""}
                  />
                  <small>
                    Any OpenAI-compatible API. Leave blank to use the shared
                    providers.
                  </small>
                </label>
                <label className="field">
                  <span>Your API key</span>
                  <input
                    onChange={(event) => setApiKeyInput(event.target.value)}
                    placeholder={agent.hasCustomKey ? "Saved - type to replace" : "sk-... or gsk_..."}
                    type="password"
                    value={apiKeyInput}
                  />
                  <small>
                    {/* Never sent back to the browser once stored, so there is
                        nothing here to reveal - only to replace. */}
                    Stored encrypted and never shown again. If your quota runs
                    out, answers fall back to the shared providers.
                  </small>
                </label>
              </>
            )}
            </>
            ) : null}
          </aside>
          <section className="settings-panel danger-panel">
            <div className="panel-heading">
              <div>
                <h2>Delete this agent</h2>
                <p>Everything it has learned and answered goes with it.</p>
              </div>
              <AlertTriangle size={18} />
            </div>
            <p className="danger-summary">
              Deleting <b>{agent.name}</b> permanently removes its{" "}
              {sources.length} source{sources.length === 1 ? "" : "s"}, every
              indexed page, and all of its conversations, tickets and captured
              leads. This cannot be undone.
            </p>
            <label className="field">
              {/* Typing the name is deliberate: agents here are routinely near
                  duplicates of one another, so a plain confirm dialog makes
                  deleting the wrong one a single misclick. */}
              <span>Type the agent name to confirm</span>
              <input
                autoComplete="off"
                onChange={(event) => setDeleteConfirmation(event.target.value)}
                placeholder={agent.name}
                value={deleteConfirmation}
              />
            </label>
            <button
              className="danger-button"
              disabled={
                deleting ||
                !deleteConfirmationMatches(deleteConfirmation, agent.name)
              }
              onClick={deleteAgent}
              type="button"
            >
              {deleting ? (
                <LoaderCircle className="spin" size={15} />
              ) : (
                <Trash2 size={15} />
              )}
              {deleting ? "Deleting..." : "Delete agent permanently"}
            </button>
          </section>
        </div>
      )}

      {tab === "appearance" && (
        <div className="appearance-layout">
          <section className="settings-panel">
            <div className="panel-heading"><div><h2>Widget appearance</h2><p>Match the agent to your product.</p></div><Palette size={18} /></div>
            <label className="field"><span>Agent name</span><input value={agent.name} onChange={(event) => patch("name", event.target.value)} /></label>
            <label className="field"><span>Description</span><input value={agent.description} onChange={(event) => patch("description", event.target.value)} /></label>
            <label className="field">
              <span>Primary color</span>
              <div className="color-field"><input type="color" value={agent.primaryColor} onChange={(event) => patch("primaryColor", event.target.value)} /><input aria-label="Primary color hex code" value={agent.primaryColor} onChange={(event) => patch("primaryColor", event.target.value)} /></div>
            </label>
            <div className="two-fields">
              <label className="field">
                <span>Logo URL</span>
                <input
                  onChange={(event) => patch("logoUrl", event.target.value || null)}
                  onBlur={(event) => patch("logoUrl", event.target.value.trim() ? normalizeUrlInput(event.target.value) : null)}
                  placeholder={agent.logoUrl?.startsWith("data:") ? "Inline SVG detected from the website" : "example.com/logo.svg"}
                  type="text"
                  inputMode="url"
                  value={agent.logoUrl?.startsWith("data:") ? "" : agent.logoUrl || ""}
                />
                <small>Detected automatically. Override it with a public image URL.</small>
              </label>
              <label className="field">
                <span>Bubble icon URL</span>
                <input
                  onChange={(event) => patch("iconUrl", event.target.value || null)}
                  onBlur={(event) => patch("iconUrl", event.target.value.trim() ? normalizeUrlInput(event.target.value) : null)}
                  placeholder="example.com/icon.png"
                  type="text"
                  inputMode="url"
                  value={agent.iconUrl || ""}
                />
                <small>The closed bubble, shown under the preview. Falls back to the logo.</small>
              </label>
            </div>
            <label className="field"><span>Widget position</span><select value={agent.widgetPosition} onChange={(event) => patch("widgetPosition", event.target.value)}><option value="right">Bottom right</option><option value="left">Bottom left</option></select></label>
            <label className="field">
              <span>Suggested questions</span>
              <textarea
                maxLength={480}
                onChange={(event) =>
                  patch(
                    "suggestedQuestions",
                    event.target.value
                      .split(/\n/)
                      .map((item) => item.trim())
                      .filter(Boolean)
                      .slice(0, 4),
                  )
                }
                placeholder={"How do refunds work?\nDo you ship internationally?\nHow do I reset my password?"}
                rows={4}
                value={agent.suggestedQuestions.join("\n")}
              />
              <small>
                One per line, up to four. Shown as tappable chips when a visitor
                opens a new chat.
              </small>
            </label>
            <label className="field">
              <span>Closed-widget messages</span>
              <textarea
                maxLength={480}
                onChange={(event) =>
                  patch(
                    "teaserMessages",
                    event.target.value
                      .split(/\n/)
                      .map((item) => item.trim())
                      .filter(Boolean)
                      .slice(0, 3),
                  )
                }
                placeholder={"Hey! Have a question?\nI can help you find the right answer."}
                rows={3}
                value={agent.teaserMessages.join("\n")}
              />
              <small>One message per line, up to three. Leave empty to hide the first-visit prompts.</small>
            </label>
            <div className="two-fields">
              <label className="field">
                <span>Returning visitor label</span>
                <input
                  maxLength={80}
                  onChange={(event) => patch("attentionMessage", event.target.value)}
                  placeholder="We're here!"
                  value={agent.attentionMessage}
                />
                <small>Shown beside the launcher after a visitor has interacted.</small>
              </label>
              <label className="field">
                <span>Help center heading</span>
                <input
                  maxLength={160}
                  onChange={(event) => patch("helpCenterGreeting", event.target.value)}
                  value={agent.helpCenterGreeting}
                />
                <small>Introduces support options and the visitor&apos;s tickets.</small>
              </label>
            </div>
            <Toggle
              detail="Let visitors open support options and revisit their tickets."
              label="Show help center"
              onChange={(value) => patch("helpCenterEnabled", value)}
              value={agent.helpCenterEnabled}
            />
            {canRemoveBranding ? (
              <Toggle
                detail="Hide or show the ChatGrain attribution below the composer."
                label='Show "Powered by ChatGrain"'
                onChange={(value) => patch("showBranding", value)}
                value={agent.showBranding}
              />
            ) : (
              <p className="studio-plan-note">
                Hiding &ldquo;Powered by ChatGrain&rdquo; is part of the Scale
                plan. <a href="/dashboard/billing">See plans</a>
              </p>
            )}
          </section>
          <div className="appearance-preview">
            <span>Preview</span>
            <ChatPanel agentId={agent.id} collectFeedback={agent.collectFeedback} embedToken={previewToken} helpCenterEnabled={agent.helpCenterEnabled} helpCenterGreeting={agent.helpCenterGreeting} iconUrl={agent.iconUrl} logoUrl={agent.logoUrl} name={agent.name} primaryColor={agent.primaryColor} showBranding={agent.showBranding} suggestedQuestions={agent.suggestedQuestions} welcomeMessage={agent.welcomeMessage} />
          </div>
        </div>
      )}

      {tab === "deploy" && (
        <div className="deploy-grid">
          <section className="settings-panel">
            <div className="panel-heading"><div><h2>Install on your website</h2><p>Paste this once before the closing body tag.</p></div><Code2 size={18} /></div>
            <div className="code-block" data-copy-source><code>{embedCode}</code><CopyButton label="Copy the install snippet" text={embedCode} /></div>
            <div className="deploy-check"><CheckCircle2 size={17} /><div><b>No framework required</b><p>The loader is asynchronous and isolates the widget inside an iframe.</p></div></div>
            <div className="deploy-check"><CheckCircle2 size={17} /><div><b>Domain controls</b><p>Use the allowlist below before sharing a production agent.</p></div></div>
            <label className="field"><span>Allowed domains (one per line)</span><textarea rows={5} placeholder={"example.com\napp.example.com"} value={agent.allowedDomains.join("\n")} onChange={(event) => patch("allowedDomains", event.target.value.split(/\n/).map((item) => item.trim()).filter(Boolean))} /></label>
          </section>
          <aside className="deploy-preview-card">
            <span><Globe2 size={18} /></span><h3>Public widget</h3>
            <p>Open the hosted widget in a clean tab and test it on mobile.</p>
            <Link href={`/widget/${agent.id}?token=${encodeURIComponent(previewToken)}`} target="_blank">Open widget <ExternalLink size={13} /></Link>
          </aside>
        </div>
      )}
      {pagesFor ? (
        <SourcePages
          agentId={agent.id}
          awaitingReview={
            job?.status === "awaiting_review" && job.sourceId === pagesFor.id
          }
          onApproved={(started) => {
            // Same as syncSource: adopt the new job locally so the progress
            // banner follows it immediately, rather than waiting for a server
            // round trip that would still be reading the old one.
            if (started) setJob(started as Job);
            setAgent((current) => ({ ...current, status: "training" }));
            router.refresh();
          }}
          onClose={() => setPagesFor(null)}
          source={pagesFor}
        />
      ) : null}
    </>
  );
}

function Toggle({ label, detail, value, onChange }: { label: string; detail: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="toggle-row">
      <span><b>{label}</b><small>{detail}</small></span>
      <input checked={value} onChange={(event) => onChange(event.target.checked)} type="checkbox" />
      <i />
    </label>
  );
}
