"use client";

import { useState } from "react";
import {
  Braces,
  ChevronDown,
  ExternalLink,
  KeyRound,
  Link2,
  LoaderCircle,
  Plus,
  Send,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Webhook,
} from "lucide-react";
import { useAskDialog } from "@/components/app/ask-dialog";

type AgentOption = { id: string; name: string };
type Parameter = { name: string; description: string; required: boolean };
type HeaderRow = { name: string; value: string };
type ActionConfig = {
  url?: string;
  events?: string[];
  secretSet?: boolean;
  method?: "GET" | "POST";
  whenToUse?: string;
  parameters?: Parameter[];
  headerNames?: string[];
  headersSet?: boolean;
  label?: string;
};
type Action = {
  id: string;
  name: string;
  description: string;
  type: string;
  enabled: boolean;
  agentId: string;
  agentName: string;
  config: ActionConfig;
};
type Delivery = {
  id: string;
  event: string;
  status: string;
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
};

const EVENTS: Array<[string, string]> = [
  ["lead.created", "A visitor leaves their contact details"],
  ["handoff.requested", "A visitor asks for a person (a ticket is opened)"],
  ["conversation.resolved", "Your team marks a conversation resolved"],
];

const TYPE_LABEL: Record<string, string> = {
  webhook: "Webhook",
  custom_api: "Custom API",
  link: "Link",
  lead_form: "Lead form",
  human_handoff: "Human handoff",
};

/** The form state for one action, shared by "create" and "edit". */
type Draft = {
  url: string;
  events: string[];
  method: "GET" | "POST";
  whenToUse: string;
  parameters: Parameter[];
  /** null keeps the saved headers; an array replaces them. */
  headers: HeaderRow[] | null;
  label: string;
};

function draftFrom(config: ActionConfig = {}): Draft {
  return {
    url: config.url ?? "",
    events: config.events ?? ["lead.created"],
    method: config.method ?? "GET",
    whenToUse: config.whenToUse ?? "",
    parameters: config.parameters ?? [],
    headers: null,
    label: config.label ?? "",
  };
}

function configFor(type: string, draft: Draft) {
  if (type === "webhook") return { url: draft.url.trim(), events: draft.events };
  if (type === "link") return { url: draft.url.trim(), label: draft.label.trim(), whenToUse: draft.whenToUse.trim() };
  return {
    method: draft.method,
    url: draft.url.trim(),
    whenToUse: draft.whenToUse.trim(),
    parameters: draft.parameters.map((p) => ({ ...p, name: p.name.trim(), description: p.description.trim() })),
    ...(draft.headers ? { headers: draft.headers.filter((h) => h.name.trim()) } : {}),
  };
}

async function readError(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null);
  return payload?.error?.message ?? fallback;
}

export function ActionManager({ initialActions, agents }: { initialActions: Action[]; agents: AgentOption[] }) {
  const [list, setList] = useState(initialActions);
  const { ask, dialog } = useAskDialog();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState(agents[0]?.id || "");
  const [type, setType] = useState("webhook");
  const [draft, setDraft] = useState<Draft>(draftFrom());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ actionId: string; value: string } | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const response = await fetch("/api/actions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, agentId, type, config: configFor(type, draft) }),
    });
    if (response.ok) {
      const payload = await response.json();
      const agentName = agents.find((agent) => agent.id === agentId)?.name || "";
      setList((current) => [{ ...payload.data, agentName }, ...current]);
      if (payload.secret) setSecret({ actionId: payload.data.id, value: payload.secret });
      setExpanded(payload.data.id);
      setName("");
      setDraft(draftFrom());
      setOpen(false);
    } else {
      setError(await readError(response, "Could not create the action."));
    }
    setBusy(false);
  }

  async function change(action: Action, values: Record<string, unknown>) {
    const response = await fetch(`/api/actions/${action.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(values),
    });
    if (!response.ok) return readError(response, "Could not save the action.");
    const payload = await response.json();
    setList((current) => current.map((item) => (item.id === action.id ? { ...item, ...payload.data } : item)));
    if (payload.secret) setSecret({ actionId: action.id, value: payload.secret });
    return null;
  }

  async function remove(action: Action) {
    const confirmed = await ask({
      title: `Delete "${action.name}"?`,
      body: <>The chatbot stops using this action immediately.</>,
      confirmLabel: "Delete",
      danger: true,
    });
    if (confirmed === null) return;
    const response = await fetch(`/api/actions/${action.id}`, { method: "DELETE" });
    if (response.ok) setList((current) => current.filter((item) => item.id !== action.id));
  }

  return (
    <>
      {dialog}
      <div className="page-heading">
        <div>
          <span className="page-eyebrow">Actions</span>
          <h1>Turn answers into outcomes</h1>
          <p>Send events to your own systems, look things up in your API, and point visitors to the right page.</p>
        </div>
        <button aria-label="New action" className="app-primary-button" disabled={!agents.length} onClick={() => setOpen(true)}>
          <Plus size={15} /> <span className="button-label">New action</span>
        </button>
      </div>
      {open && (
        <form className="inline-create-card action-create" onSubmit={create}>
          <label className="field"><span>Name</span><input autoFocus onChange={(event) => setName(event.target.value)} placeholder={type === "webhook" ? "Send leads to our CRM" : type === "link" ? "Booking page" : "Order status lookup"} required value={name} /></label>
          <label className="field"><span>Chatbot</span><select onChange={(event) => setAgentId(event.target.value)} value={agentId}>{agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
          <label className="field">
            <span>Type</span>
            <select onChange={(event) => setType(event.target.value)} value={type}>
              <option value="webhook">Webhook: send events to your URL</option>
              <option value="custom_api">Custom API: let the chatbot look things up</option>
              <option value="link">Link: send visitors to a page</option>
            </select>
          </label>
          <ActionFields draft={draft} onChange={setDraft} type={type} />
          {error ? <p className="form-error">{error}</p> : null}
          <div>
            <button className="app-secondary-button" onClick={() => setOpen(false)} type="button">Cancel</button>
            <button className="app-primary-button" disabled={busy}>{busy && <LoaderCircle className="spin" size={14} />} Create</button>
          </div>
        </form>
      )}
      <section className="data-card">
        <div className="data-toolbar"><span><Braces size={15} /> Configured actions</span><i>{list.length} total</i></div>
        {list.length ? (
          <div className="action-items">
            {list.map((action) => (
              <div className="action-item" key={action.id}>
                <article>
                  <span>{action.type === "webhook" ? <Webhook size={17} /> : action.type === "link" ? <Link2 size={17} /> : <Braces size={17} />}</span>
                  <div>
                    <b>{action.name}</b>
                    <small>{TYPE_LABEL[action.type] ?? action.type} · {action.agentName}</small>
                  </div>
                  <button
                    aria-expanded={expanded === action.id}
                    aria-label="Settings"
                    className="action-expand"
                    onClick={() => setExpanded((current) => (current === action.id ? null : action.id))}
                    title="Settings"
                    type="button"
                  >
                    <ChevronDown size={16} />
                  </button>
                  <button aria-label={action.enabled ? "Disable" : "Enable"} onClick={() => void change(action, { enabled: !action.enabled })} title={action.enabled ? "Disable this action" : "Enable this action"} type="button">{action.enabled ? <ToggleRight size={24} /> : <ToggleLeft size={24} />}</button>
                  <button aria-label="Delete" onClick={() => remove(action)} title="Delete this action" type="button"><Trash2 size={14} /></button>
                </article>
                {secret?.actionId === action.id ? (
                  <div className="action-secret">
                    <KeyRound size={14} />
                    <div>
                      <b>Signing secret, shown once</b>
                      <code>{secret.value}</code>
                      <small>Copy it now. Your server uses it to check that a request came from ChatGrain (see the X-ChatGrain-Signature header).</small>
                    </div>
                    <button className="app-secondary-button" onClick={() => setSecret(null)} type="button">Done</button>
                  </div>
                ) : null}
                {expanded === action.id ? <ActionEditor action={action} onSave={change} /> : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="data-empty"><Braces size={25} /><b>No actions yet</b><span>Lead forms and human handoff are built into every chatbot. Add a webhook, an API lookup or a link here.</span></div>
        )}
      </section>
    </>
  );
}

function ActionEditor({
  action,
  onSave,
}: {
  action: Action;
  onSave: (action: Action, values: Record<string, unknown>) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<Draft>(draftFrom(action.config));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [testValues, setTestValues] = useState<Record<string, string>>({});
  const [deliveries, setDeliveries] = useState<Delivery[] | null>(null);

  if (action.type === "lead_form" || action.type === "human_handoff") {
    return (
      <div className="action-editor">
        <p className="action-note">
          {action.type === "lead_form" ? "Lead forms" : "Human handoff"} are built into every chatbot, so this entry does nothing on its own.
          You can delete it. To send leads or handoffs to your own system, add a Webhook action.
        </p>
      </div>
    );
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    const error = await onSave(action, { config: configFor(action.type, draft) });
    setMessage(error ? { ok: false, text: error } : { ok: true, text: "Saved." });
    if (!error) setDraft((current) => ({ ...current, headers: null }));
    setBusy(false);
  }

  async function test() {
    setBusy(true);
    setMessage(null);
    const response = await fetch(`/api/actions/${action.id}/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ parameters: testValues }),
    });
    if (!response.ok) {
      setMessage({ ok: false, text: await readError(response, "The test could not run.") });
    } else {
      const { data } = await response.json();
      setMessage({
        ok: data.ok,
        text: data.ok
          ? `Success (HTTP ${data.status}).${data.preview ? ` Response: ${data.preview.slice(0, 300)}` : ""}`
          : `Failed: ${data.error ?? `HTTP ${data.status}`}`,
      });
      if (action.type === "webhook") void loadDeliveries();
    }
    setBusy(false);
  }

  async function loadDeliveries() {
    const response = await fetch(`/api/actions/${action.id}/deliveries`);
    if (response.ok) setDeliveries((await response.json()).data);
  }

  return (
    <div className="action-editor">
      <ActionFields draft={draft} onChange={setDraft} savedHeaderNames={action.config.headerNames} type={action.type} />
      {action.type === "custom_api" && draft.parameters.length ? (
        <div className="action-test-values">
          <span>Test values</span>
          {draft.parameters.map((parameter) => (
            <input
              key={parameter.name}
              onChange={(event) => setTestValues((current) => ({ ...current, [parameter.name]: event.target.value }))}
              placeholder={parameter.name}
              value={testValues[parameter.name] ?? ""}
            />
          ))}
        </div>
      ) : null}
      {message ? <p className={message.ok ? "action-result ok" : "action-result bad"}>{message.text}</p> : null}
      <div className="action-editor-buttons">
        <button className="app-primary-button" disabled={busy} onClick={() => void save()} type="button">
          {busy ? <LoaderCircle className="spin" size={14} /> : null} Save
        </button>
        {action.type !== "link" ? (
          <button className="app-secondary-button" disabled={busy} onClick={() => void test()} type="button">
            <Send size={14} /> {action.type === "webhook" ? "Send test event" : "Test call"}
          </button>
        ) : (
          <a className="app-secondary-button" href={action.config.url} rel="noreferrer" target="_blank">
            <ExternalLink size={14} /> Open page
          </a>
        )}
        {action.type === "webhook" ? (
          <>
            <button className="app-secondary-button" disabled={busy} onClick={() => void onSave(action, { rotateSecret: true })} type="button">
              <KeyRound size={14} /> New signing secret
            </button>
            <button className="app-secondary-button" onClick={() => void loadDeliveries()} type="button">Recent deliveries</button>
          </>
        ) : null}
      </div>
      {deliveries ? (
        deliveries.length ? (
          <table className="action-deliveries">
            <thead><tr><th>When</th><th>Event</th><th>Status</th><th>Tries</th><th>Last answer</th></tr></thead>
            <tbody>
              {deliveries.map((delivery) => (
                <tr key={delivery.id}>
                  <td>{new Date(delivery.createdAt).toLocaleString()}</td>
                  <td>{delivery.event}</td>
                  <td className={`delivery-${delivery.status}`}>{delivery.status}</td>
                  <td>{delivery.attempts}</td>
                  <td>{delivery.lastStatusCode ? `HTTP ${delivery.lastStatusCode}` : delivery.lastError ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="action-note">No deliveries yet.</p>
        )
      ) : null}
    </div>
  );
}

function ActionFields({
  type,
  draft,
  onChange,
  savedHeaderNames,
}: {
  type: string;
  draft: Draft;
  onChange: (draft: Draft) => void;
  savedHeaderNames?: string[];
}) {
  const set = (values: Partial<Draft>) => onChange({ ...draft, ...values });

  if (type === "webhook") {
    return (
      <div className="action-fields">
        <label className="field">
          <span>URL</span>
          <input onChange={(event) => set({ url: event.target.value })} placeholder="https://example.com/chatgrain-webhook" required type="url" value={draft.url} />
          <small>ChatGrain sends a signed POST with a JSON body to this address.</small>
        </label>
        <fieldset className="action-events">
          <legend>Send when</legend>
          {EVENTS.map(([value, label]) => (
            <label key={value}>
              <input
                checked={draft.events.includes(value)}
                onChange={(event) =>
                  set({ events: event.target.checked ? [...draft.events, value] : draft.events.filter((item) => item !== value) })
                }
                type="checkbox"
              />
              {label}
            </label>
          ))}
        </fieldset>
      </div>
    );
  }

  const whenToUse = (
    <label className="field">
      <span>When should the chatbot use this?</span>
      <textarea
        onChange={(event) => set({ whenToUse: event.target.value })}
        placeholder={type === "link" ? "When the visitor wants to book an appointment or a demo." : "When the visitor asks where their order is or about its delivery status."}
        required
        rows={2}
        value={draft.whenToUse}
      />
    </label>
  );

  if (type === "link") {
    return (
      <div className="action-fields">
        <label className="field"><span>Page URL</span><input onChange={(event) => set({ url: event.target.value })} placeholder="https://example.com/book" required type="url" value={draft.url} /></label>
        <label className="field"><span>Link text</span><input onChange={(event) => set({ label: event.target.value })} placeholder="Book a demo" required value={draft.label} /></label>
        {whenToUse}
      </div>
    );
  }

  const headers = draft.headers ?? (savedHeaderNames ?? []).map((headerName) => ({ name: headerName, value: "" }));
  return (
    <div className="action-fields">
      <div className="two-fields">
        <label className="field">
          <span>Method</span>
          <select onChange={(event) => set({ method: event.target.value as "GET" | "POST" })} value={draft.method}>
            <option value="GET">GET</option>
            <option value="POST">POST</option>
          </select>
        </label>
        <label className="field">
          <span>URL</span>
          <input onChange={(event) => set({ url: event.target.value })} placeholder="https://api.example.com/orders/{orderNumber}" required type="url" value={draft.url} />
        </label>
      </div>
      <small className="action-hint">
        Put a parameter in the URL as {"{name}"}. Other parameters go in the query string (GET) or the JSON body (POST).
      </small>
      <p className="action-warning">
        <b>Anyone chatting can use this.</b> Visitors are not signed in, so the chatbot cannot tell who they are. Only connect
        an API that is safe to answer for anyone: for an order lookup, ask for the order number and the email used to
        order, and have your API return only order status, never addresses, payment details or other customers&apos; data.
      </p>
      {whenToUse}
      <div className="action-rows">
        <span>Parameters the chatbot collects from the visitor</span>
        {draft.parameters.map((parameter, index) => (
          <div className="action-row" key={index}>
            <input
              aria-label="Parameter name"
              onChange={(event) => set({ parameters: draft.parameters.map((item, i) => (i === index ? { ...item, name: event.target.value } : item)) })}
              placeholder="orderNumber"
              value={parameter.name}
            />
            <input
              aria-label="What it is"
              onChange={(event) => set({ parameters: draft.parameters.map((item, i) => (i === index ? { ...item, description: event.target.value } : item)) })}
              placeholder="The order number, e.g. 10452"
              value={parameter.description}
            />
            <label className="action-required">
              <input
                checked={parameter.required}
                onChange={(event) => set({ parameters: draft.parameters.map((item, i) => (i === index ? { ...item, required: event.target.checked } : item)) })}
                type="checkbox"
              />
              Required
            </label>
            <button aria-label="Remove parameter" onClick={() => set({ parameters: draft.parameters.filter((_, i) => i !== index) })} type="button"><Trash2 size={13} /></button>
          </div>
        ))}
        <button className="app-secondary-button" disabled={draft.parameters.length >= 10} onClick={() => set({ parameters: [...draft.parameters, { name: "", description: "", required: true }] })} type="button">
          <Plus size={13} /> Add parameter
        </button>
      </div>
      <div className="action-rows">
        <span>Headers (for an API key). Values are stored encrypted and never shown again; type them again to change them.</span>
        {headers.map((header, index) => (
          <div className="action-row" key={index}>
            <input
              aria-label="Header name"
              onChange={(event) => set({ headers: headers.map((item, i) => (i === index ? { ...item, name: event.target.value } : item)) })}
              placeholder="Authorization"
              value={header.name}
            />
            <input
              aria-label="Header value"
              autoComplete="off"
              onChange={(event) => set({ headers: headers.map((item, i) => (i === index ? { ...item, value: event.target.value } : item)) })}
              placeholder={draft.headers === null ? "Saved" : "Bearer ..."}
              type="password"
              value={header.value}
            />
            <button aria-label="Remove header" onClick={() => set({ headers: headers.filter((_, i) => i !== index) })} type="button"><Trash2 size={13} /></button>
          </div>
        ))}
        <button className="app-secondary-button" disabled={headers.length >= 10} onClick={() => set({ headers: [...headers, { name: "", value: "" }] })} type="button">
          <Plus size={13} /> Add header
        </button>
      </div>
    </div>
  );
}
