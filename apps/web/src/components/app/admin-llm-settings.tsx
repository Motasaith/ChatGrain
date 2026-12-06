"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { KeyRound, LoaderCircle } from "lucide-react";
import type { LlmSettingsView } from "@/lib/llm/platform-settings";

type Slot = "primary" | "backup";

/**
 * The main and backup model, and their API keys, for every chatbot that has
 * not been given a model of its own. Keys are write-only: the page only ever
 * learns whether one is set.
 */
export function AdminLlmSettings({
  settings,
  models,
}: {
  settings: LlmSettingsView;
  models: string[];
}) {
  const router = useRouter();
  const [primaryModel, setPrimaryModel] = useState(settings.primary.model);
  const [backupModel, setBackupModel] = useState(settings.backup.model ?? "");
  const [keys, setKeys] = useState<Record<Slot, string>>({ primary: "", backup: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const changed =
    primaryModel.trim() !== settings.primary.model ||
    backupModel.trim() !== (settings.backup.model ?? "") ||
    Boolean(keys.primary.trim() || keys.backup.trim());

  async function save(extra: Record<string, unknown> = {}) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/llm-settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          primaryModel: primaryModel.trim() || null,
          backupModel: backupModel.trim() || null,
          primaryApiKey: keys.primary.trim() || undefined,
          backupApiKey: keys.backup.trim() || undefined,
          ...extra,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message ?? "Could not save the AI models.");
      setKeys({ primary: "", backup: "" });
      setMessage({ ok: true, text: "Saved. Every chatbot on the platform default uses this within 30 seconds." });
      router.refresh();
    } catch (reason) {
      setMessage({ ok: false, text: reason instanceof Error ? reason.message : "Could not save the AI models." });
    } finally {
      setBusy(false);
    }
  }

  const listId = "admin-llm-models";

  return (
    <form
      className="admin-llm"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {/* A datalist, not a select: the list comes from the provider and can be
          empty or late, and a model it does not list may still be served. */}
      <datalist id={listId}>
        {models.map((model) => (
          <option key={model} value={model} />
        ))}
      </datalist>
      {(
        [
          ["primary", "Main model", "Answers every question first.", primaryModel, setPrimaryModel],
          ["backup", "Backup model", "Used when the main model is down, rate limited or out of quota.", backupModel, setBackupModel],
        ] as const
      ).map(([slot, title, detail, value, setValue]) => {
        const info = settings[slot];
        return (
          <fieldset className="admin-llm-slot" key={slot}>
            <legend>{title}</legend>
            <small>{detail}</small>
            <label className="field">
              <span>Model</span>
              <input
                list={listId}
                onChange={(event) => setValue(event.target.value)}
                placeholder={slot === "backup" ? "None" : "Model name"}
                spellCheck={false}
                autoCapitalize="none"
                value={value}
              />
              <small>
                {info.envModel
                  ? `Server file (.env) says ${info.envModel}.`
                  : slot === "backup"
                    ? "No backup in the server file."
                    : ""}
                {models.length ? ` ${models.length} models available; start typing to pick one.` : " The model list could not be loaded; type the name."}
              </small>
            </label>
            <label className="field">
              <span>API key</span>
              <input
                autoComplete="off"
                onChange={(event) => setKeys((current) => ({ ...current, [slot]: event.target.value }))}
                placeholder={
                  info.keyFromAdmin
                    ? "Saved here. Type to replace"
                    : info.keySet
                      ? "Using the key in the server file. Type to replace"
                      : "No key set"
                }
                type="password"
                value={keys[slot]}
              />
              <small className="admin-llm-key">
                <KeyRound size={12} />
                {info.keyFromAdmin ? "Set on this page, stored encrypted." : info.keySet ? "From the server file (.env)." : "None."}
                {info.keyFromAdmin ? (
                  <button
                    className="admin-llm-link"
                    disabled={busy}
                    onClick={() => void save(slot === "primary" ? { clearPrimaryKey: true } : { clearBackupKey: true })}
                    type="button"
                  >
                    Use the server file key again
                  </button>
                ) : null}
              </small>
            </label>
          </fieldset>
        );
      })}
      <div className="admin-llm-actions">
        <small>
          Endpoint: {settings.baseUrl ?? "not configured"}
          {settings.updatedBy && settings.updatedAt
            ? ` · last changed by ${settings.updatedBy}, ${new Date(settings.updatedAt).toLocaleString("en")}`
            : ""}
        </small>
        {message ? <small className={message.ok ? "admin-good-text" : "admin-bad-text"}>{message.text}</small> : null}
        <button className="app-primary-button" disabled={busy || !changed || !primaryModel.trim()} type="submit">
          {busy ? <LoaderCircle className="spin" size={14} /> : null}
          Save AI models
        </button>
      </div>
    </form>
  );
}
