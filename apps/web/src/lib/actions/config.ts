import { randomBytes } from "node:crypto";
import { z } from "zod";
import { AppError } from "@/lib/http/errors";
import { decryptSecret, encryptSecret } from "@/lib/security/secrets";

/**
 * What each action type stores in `actions.config`, and what the dashboard is
 * allowed to see of it.
 *
 * Secrets (a webhook's signing secret, a custom API's headers) are encrypted
 * at rest and never sent back to the browser: the page only learns whether
 * one is set. Lead forms and human handoff are built into every chatbot, so
 * they carry no configuration here.
 */

export const WEBHOOK_EVENTS = [
  "lead.created",
  "handoff.requested",
  "conversation.resolved",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

const httpUrl = z
  .string()
  .trim()
  .max(2_000)
  .refine((value) => /^https?:\/\//i.test(value), "Use a full http(s) address.");

const parameterName = z
  .string()
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/, "Use letters, digits and underscores, starting with a letter.");

const whenToUse = z.string().trim().min(10, "Describe when the chatbot should use this.").max(500);

export const webhookInput = z.object({
  url: httpUrl,
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1, "Pick at least one event."),
});

export const customApiInput = z.object({
  method: z.enum(["GET", "POST"]),
  url: httpUrl,
  whenToUse,
  parameters: z
    .array(
      z.object({
        name: parameterName,
        description: z.string().trim().min(2).max(200),
        required: z.boolean(),
      }),
    )
    .max(10),
  /** Write-only. Omitted keeps the saved headers; an empty array clears them. */
  headers: z
    .array(z.object({ name: z.string().trim().min(1).max(100), value: z.string().max(2_000) }))
    .max(10)
    .optional(),
});

export const linkInput = z.object({
  url: httpUrl,
  label: z.string().trim().min(2).max(80),
  whenToUse,
});

export type WebhookConfig = z.infer<typeof webhookInput> & { secretEncrypted?: string };
export type CustomApiConfig = Omit<z.infer<typeof customApiInput>, "headers"> & {
  headersEncrypted?: string | null;
  headerNames?: string[];
};
export type LinkConfig = z.infer<typeof linkInput>;

/** Types a customer can still create. The other two are built in. */
export const CREATABLE_ACTION_TYPES = ["webhook", "custom_api", "link"] as const;

function invalid(error: z.ZodError): never {
  const first = error.issues[0];
  throw new AppError(
    "INVALID_ACTION_CONFIG",
    first ? `${first.path.join(".") || "config"}: ${first.message}` : "The action settings are not valid.",
    400,
  );
}

/**
 * Validates the settings sent by the dashboard and turns them into what is
 * stored, keeping saved secrets the dashboard did not resend.
 *
 * Returns the one-time secret for a new webhook so the dashboard can show it
 * once; it is never readable again.
 */
export function storedActionConfig(
  type: string,
  input: unknown,
  previous: Record<string, unknown> = {},
): { config: Record<string, unknown>; newSecret?: string } {
  if (type === "webhook") {
    const parsed = webhookInput.safeParse(input);
    if (!parsed.success) invalid(parsed.error);
    const existing = typeof previous.secretEncrypted === "string" ? previous.secretEncrypted : undefined;
    if (existing) return { config: { ...parsed.data, secretEncrypted: existing } };
    const secret = `whsec_${randomBytes(24).toString("base64url")}`;
    return { config: { ...parsed.data, secretEncrypted: encryptSecret(secret) }, newSecret: secret };
  }
  if (type === "custom_api") {
    const parsed = customApiInput.safeParse(input);
    if (!parsed.success) invalid(parsed.error);
    const { headers, ...rest } = parsed.data;
    const kept = {
      headersEncrypted: (previous.headersEncrypted as string | null | undefined) ?? null,
      headerNames: Array.isArray(previous.headerNames) ? (previous.headerNames as string[]) : [],
    };
    const nextHeaders =
      headers === undefined
        ? kept
        : headers.length
          ? {
              headersEncrypted: encryptSecret(JSON.stringify(Object.fromEntries(headers.map((h) => [h.name, h.value])))),
              headerNames: headers.map((h) => h.name),
            }
          : { headersEncrypted: null, headerNames: [] };
    return { config: { ...rest, ...nextHeaders } };
  }
  if (type === "link") {
    const parsed = linkInput.safeParse(input);
    if (!parsed.success) invalid(parsed.error);
    return { config: parsed.data };
  }
  return { config: {} };
}

/** A webhook secret rotated on request. */
export function rotatedWebhookSecret(config: Record<string, unknown>) {
  const secret = `whsec_${randomBytes(24).toString("base64url")}`;
  return { config: { ...config, secretEncrypted: encryptSecret(secret) }, newSecret: secret };
}

/** The settings without secrets, for the dashboard. */
export function publicActionConfig(type: string, config: Record<string, unknown> | null | undefined) {
  const value = config ?? {};
  if (type === "webhook") {
    const { secretEncrypted, ...rest } = value;
    return { ...rest, secretSet: Boolean(secretEncrypted) };
  }
  if (type === "custom_api") {
    const { headersEncrypted, ...rest } = value;
    return { ...rest, headersSet: Boolean(headersEncrypted) };
  }
  return value;
}

export function customApiHeaders(config: CustomApiConfig): Record<string, string> {
  const raw = decryptSecret(config.headersEncrypted);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}
