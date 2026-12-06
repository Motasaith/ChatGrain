"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Check, LoaderCircle, Save } from "lucide-react";

export function WorkspaceSettings({
  initialName,
  slug,
  email,
}: {
  initialName: string;
  slug: string;
  email: string;
}) {
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const response = await fetch("/api/workspace", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        // A failed save used to look exactly like a page that did nothing.
        const payload = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(payload?.error?.message || "The workspace could not be saved. Try again.");
        return;
      }
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1800);
    } catch {
      setError("You appear to be offline. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-page-grid">
      <form className="settings-panel" onSubmit={submit}>
        <div className="panel-heading"><div><h2>Workspace</h2><p>The name your team sees across the dashboard.</p></div></div>
        <label className="field"><span>Workspace name</span><input maxLength={80} onChange={(event) => setName(event.target.value)} required value={name} /></label>
        <label className="field"><span>Workspace ID</span><input disabled value={slug} /><small>Used when you contact support about this workspace.</small></label>
        <div className="settings-save-row">
          {saved && <span><Check size={12} /> Saved</span>}
          {error && <span className="settings-save-error" role="alert">{error}</span>}
          <button className="app-primary-button" disabled={busy || !name.trim()}>{busy ? <LoaderCircle className="spin" size={14} /> : <Save size={14} />} Save workspace</button>
        </div>
      </form>
      <aside className="settings-panel">
        <div className="panel-heading"><div><h2>Your account</h2><p>Signed in as {email}.</p></div></div>
        <div className="settings-links">
          <Link href="/dashboard/account">Profile, email and password <ArrowRight size={14} /></Link>
          <Link href="/dashboard/billing">Plan and usage <ArrowRight size={14} /></Link>
          <Link href="/dashboard/docs">Help and guides <ArrowRight size={14} /></Link>
        </div>
      </aside>
    </div>
  );
}
