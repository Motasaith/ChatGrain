import { safeFetch } from "@/lib/security/public-url";
import { customApiHeaders, type CustomApiConfig } from "./config";

/**
 * Calling a customer's own API on a visitor's behalf ("where is order 1234?").
 *
 * The values come from the visitor via the model, so they are untrusted:
 * only declared parameters are used, each is length-limited, values in the
 * path are URL-encoded, and the request goes through safeFetch, which refuses
 * private and internal addresses.
 */

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;

export function cleanParameters(config: CustomApiConfig, raw: Record<string, unknown>) {
  const declared = new Set(config.parameters.map((parameter) => parameter.name));
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw ?? {})) {
    if (!declared.has(name)) continue;
    if (typeof value !== "string" && typeof value !== "number") continue;
    const text = String(value).trim().slice(0, 200);
    if (text) values[name] = text;
  }
  return values;
}

export function missingParameters(config: CustomApiConfig, values: Record<string, string>) {
  return config.parameters.filter((parameter) => parameter.required && !values[parameter.name]);
}

export function buildCustomApiRequest(config: CustomApiConfig, values: Record<string, string>) {
  const used = new Set<string>();
  const filled = config.url.replace(PLACEHOLDER, (_, name: string) => {
    used.add(name);
    return encodeURIComponent(values[name] ?? "");
  });
  const rest = Object.entries(values).filter(([name]) => !used.has(name));
  if (config.method === "GET") {
    const url = new URL(filled);
    for (const [name, value] of rest) url.searchParams.set(name, value);
    return { method: "GET" as const, url: url.toString(), body: undefined };
  }
  return { method: "POST" as const, url: filled, body: JSON.stringify(Object.fromEntries(rest)) };
}

export type CustomApiResult = { ok: boolean; status: number | null; text: string; error: string | null };

export async function callCustomApi(
  config: CustomApiConfig,
  values: Record<string, string>,
): Promise<CustomApiResult> {
  try {
    const request = buildCustomApiRequest(config, values);
    const { response } = await safeFetch(request.url, {
      method: request.method,
      body: request.body,
      timeoutMs: 8_000,
      maxBytes: 200_000,
      headers: {
        accept: "application/json, text/plain;q=0.9, */*;q=0.5",
        "user-agent": "ChatGrain-Actions/1.0",
        ...(request.body ? { "content-type": "application/json" } : {}),
        ...customApiHeaders(config),
      },
    });
    const text = (await response.text()).slice(0, 6_000);
    return {
      ok: response.ok,
      status: response.status,
      text,
      error: response.ok ? null : `The API answered ${response.status}`,
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      text: "",
      error: (error instanceof Error ? error.message : "The request failed").slice(0, 300),
    };
  }
}
