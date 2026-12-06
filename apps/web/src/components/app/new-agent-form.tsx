"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { pageLimitOptions } from "@/lib/agents/page-limit-options";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Globe2,
  LoaderCircle,
  ScanSearch,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { normalizeUrlInput } from "@/lib/security/normalize-url";

type CreateResponse = {
  data?: {
    agent: { id: string };
    job: { id: string } | null;
  };
  error?: { message?: string };
};

export function NewAgentForm({
  crawlLimit,
  isAdmin,
  initialUrl = "",
}: {
  crawlLimit: number;
  isAdmin: boolean;
  /** Prefilled from the homepage hero, which submits the address here. */
  initialUrl?: string;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [url, setUrl] = useState(initialUrl);
  const [pageLimit, setPageLimit] = useState(10_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/agents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          websiteUrl: url.trim() ? normalizeUrlInput(url) : undefined,
          pageLimit,
        }),
      });
      const payload = (await response.json()) as CreateResponse;
      if (!response.ok || !payload.data) {
        throw new Error(payload.error?.message || "Could not create the agent.");
      }
      const jobQuery = payload.data.job
        ? `?job=${payload.data.job.id}`
        : "";
      router.push(`/dashboard/agents/${payload.data.agent.id}${jobQuery}`);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong.");
      setBusy(false);
    }
  }

  return (
    <div className="create-agent-layout">
      <section className="create-agent-form">
        <Link href="/dashboard/agents" className="quiet-back-link">
          <ArrowLeft size={14} /> Agents
        </Link>
        <span className="page-eyebrow">New agent</span>
        <h1>Turn your website into a reliable support agent.</h1>
        <p className="create-lead">
          Add one URL. ChatGrain discovers useful pages, removes navigation noise,
          detects your brand, and builds a cited knowledge index.
        </p>

        <form onSubmit={submit}>
          <label className="field">
            <span>Agent name</span>
            <input
              autoFocus
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              placeholder="Acme support"
              required
              value={name}
            />
          </label>
          <label className="field">
            {/* Marked on the label itself. The sentence under the field
                already said an agent could be created empty, but a label is
                read and helper text is skimmed - and somebody who does not
                have a URL to hand needs to know that before they go looking
                for one. */}
            <span>Website URL <small className="field-optional">(optional)</small></span>
            <div className="field-with-icon">
              <Globe2 size={17} />
              <input
                inputMode="url"
                onChange={(event) => setUrl(event.target.value)}
                placeholder="docs.example.com"
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={url}
              />
            </div>
            <small>You can create an empty agent and add sources later.</small>
          </label>
          <label className="field">
            <span>Maximum pages</span>
            <select
              onChange={(event) => setPageLimit(Number(event.target.value))}
              value={pageLimit}
            >
              {pageLimitOptions(crawlLimit).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <small>
              {/* The cap is deployment configuration, and a crawl that stops
                  early is indistinguishable from a small site unless the
                  ceiling is stated up front. */}
              Your plan allows up to {crawlLimit.toLocaleString()} pages
              per source. A crawl stops as soon as it reaches the limit, so set
              it above your real page count.
              {isAdmin
                ? " Raise ADMIN_CRAWL_MAX_PAGES to go higher."
                : ""}
            </small>
          </label>
          {error && <div className="form-error">{error}</div>}
          <button className="app-primary-button create-submit" disabled={busy}>
            {busy ? (
              <>
                <LoaderCircle className="spin" size={16} /> Creating agent
              </>
            ) : (
              <>
                Create and train <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>
      </section>

      <aside className="create-agent-aside">
        <div className="crawl-preview">
          <div className="crawl-preview-top">
            <span><ScanSearch size={14} /> Automatic setup</span>
            <i>Live</i>
          </div>
          {[
            ["Discover", "Sitemap, links, and robots.txt"],
            ["Extract", "Readable content and metadata"],
            ["Index", "Hybrid semantic and keyword search"],
            ["Style", "Logo, icon, and primary colors"],
          ].map(([title, detail], index) => (
            <div className="crawl-preview-row" key={title}>
              <span>{index + 1}</span>
              <div><b>{title}</b><small>{detail}</small></div>
              <Check size={14} />
            </div>
          ))}
        </div>
        <div className="reliability-note">
          <ShieldCheck size={20} />
          <div>
            <b>Grounded by default</b>
            <p>
              Answers below the confidence threshold fall back safely instead
              of inventing details.
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}
