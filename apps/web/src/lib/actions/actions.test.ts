import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/client", () => ({ db: {} }));

import { customApiHeaders, publicActionConfig, rotatedWebhookSecret, storedActionConfig, type CustomApiConfig } from "./config";
import { buildCustomApiRequest, cleanParameters, missingParameters } from "./custom-api";
import { MAX_ATTEMPTS, nextRetryDelay } from "./deliver";
import { signWebhook, verifyWebhook } from "./signature";
import { parseActionChoice } from "@/lib/llm/client";

const KEY = Buffer.alloc(32, 9).toString("base64");
const original = process.env.SECRET_ENCRYPTION_KEY;
beforeEach(() => {
  process.env.SECRET_ENCRYPTION_KEY = KEY;
});
afterEach(() => {
  if (original === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
  else process.env.SECRET_ENCRYPTION_KEY = original;
});

const orderApi: CustomApiConfig = {
  method: "GET",
  url: "https://api.example.com/orders/{orderNumber}",
  whenToUse: "When the visitor asks where their order is.",
  parameters: [
    { name: "orderNumber", description: "The order number", required: true },
    { name: "email", description: "The email used to order", required: false },
  ],
};

describe("storedActionConfig", () => {
  it("creates a webhook with a one-time secret that is stored encrypted", () => {
    const { config, newSecret } = storedActionConfig("webhook", { url: "https://hooks.example.com/x", events: ["lead.created"] });
    expect(newSecret).toMatch(/^whsec_/);
    expect(config.secretEncrypted).toBeTypeOf("string");
    expect(JSON.stringify(config)).not.toContain(newSecret!);
  });

  it("keeps the saved webhook secret on edit", () => {
    const first = storedActionConfig("webhook", { url: "https://hooks.example.com/x", events: ["lead.created"] });
    const second = storedActionConfig("webhook", { url: "https://hooks.example.com/y", events: ["handoff.requested"] }, first.config);
    expect(second.newSecret).toBeUndefined();
    expect(second.config.secretEncrypted).toBe(first.config.secretEncrypted);
  });

  it("rejects a bad URL, an unknown event and no events", () => {
    expect(() => storedActionConfig("webhook", { url: "example.com", events: ["lead.created"] })).toThrow();
    expect(() => storedActionConfig("webhook", { url: "https://a.example.com", events: ["order.paid"] })).toThrow();
    expect(() => storedActionConfig("webhook", { url: "https://a.example.com", events: [] })).toThrow();
  });

  it("encrypts custom API headers, keeps them when omitted, clears them when empty", () => {
    const input = { ...orderApi, headers: [{ name: "Authorization", value: "Bearer s3cret" }] };
    const first = storedActionConfig("custom_api", input).config;
    expect(JSON.stringify(first)).not.toContain("s3cret");
    expect(first.headerNames).toEqual(["Authorization"]);
    expect(customApiHeaders(first as CustomApiConfig)).toEqual({ Authorization: "Bearer s3cret" });

    const kept = storedActionConfig("custom_api", orderApi, first).config;
    expect(kept.headersEncrypted).toBe(first.headersEncrypted);

    const cleared = storedActionConfig("custom_api", { ...orderApi, headers: [] }, first).config;
    expect(cleared.headersEncrypted).toBeNull();
    expect(cleared.headerNames).toEqual([]);
  });

  it("rejects a parameter name that is not an identifier", () => {
    const bad = { ...orderApi, parameters: [{ name: "order number", description: "x y", required: true }] };
    expect(() => storedActionConfig("custom_api", bad)).toThrow();
  });

  it("validates a link", () => {
    const ok = storedActionConfig("link", { url: "https://example.com/book", label: "Book a demo", whenToUse: "When they want a demo call." });
    expect(ok.config.label).toBe("Book a demo");
    expect(() => storedActionConfig("link", { url: "https://example.com", label: "", whenToUse: "short" })).toThrow();
  });
});

describe("publicActionConfig", () => {
  it("never returns secrets", () => {
    const webhook = storedActionConfig("webhook", { url: "https://hooks.example.com/x", events: ["lead.created"] }).config;
    const shown = publicActionConfig("webhook", webhook);
    expect(shown).not.toHaveProperty("secretEncrypted");
    expect(shown).toMatchObject({ secretSet: true });

    const api = storedActionConfig("custom_api", { ...orderApi, headers: [{ name: "X-Key", value: "abc" }] }).config;
    const apiShown = publicActionConfig("custom_api", api);
    expect(apiShown).not.toHaveProperty("headersEncrypted");
    expect(apiShown).toMatchObject({ headersSet: true, headerNames: ["X-Key"] });
  });

  it("rotates a webhook secret", () => {
    const first = storedActionConfig("webhook", { url: "https://hooks.example.com/x", events: ["lead.created"] });
    const rotated = rotatedWebhookSecret(first.config);
    expect(rotated.newSecret).not.toBe(first.newSecret);
    expect(rotated.config.secretEncrypted).not.toBe(first.config.secretEncrypted);
  });
});

describe("custom API requests", () => {
  it("keeps only declared parameters, trimmed and capped", () => {
    const values = cleanParameters(orderApi, { orderNumber: " 1042 ", admin: "true", email: "x".repeat(500) });
    expect(values).toEqual({ orderNumber: "1042", email: "x".repeat(200) });
  });

  it("lists missing required parameters", () => {
    expect(missingParameters(orderApi, {}).map((p) => p.name)).toEqual(["orderNumber"]);
    expect(missingParameters(orderApi, { orderNumber: "1" })).toEqual([]);
  });

  it("URL-encodes path values and puts the rest in the query for GET", () => {
    const request = buildCustomApiRequest(orderApi, { orderNumber: "../admin?x=1", email: "a@b.co" });
    expect(request.url).toBe("https://api.example.com/orders/..%2Fadmin%3Fx%3D1?email=a%40b.co");
    expect(request.body).toBeUndefined();
  });

  it("puts the rest in a JSON body for POST", () => {
    const request = buildCustomApiRequest({ ...orderApi, method: "POST" }, { orderNumber: "7", email: "a@b.co" });
    expect(request.url).toBe("https://api.example.com/orders/7");
    expect(JSON.parse(request.body!)).toEqual({ email: "a@b.co" });
  });
});

describe("webhook signatures", () => {
  it("verifies its own signature and rejects tampering and old timestamps", () => {
    const now = Date.now();
    const ts = Math.floor(now / 1000);
    const signature = signWebhook("whsec_test", ts, '{"a":1}');
    expect(verifyWebhook("whsec_test", ts, '{"a":1}', signature, { now })).toBe(true);
    expect(verifyWebhook("whsec_test", ts, '{"a":2}', signature, { now })).toBe(false);
    expect(verifyWebhook("whsec_other", ts, '{"a":1}', signature, { now })).toBe(false);
    expect(verifyWebhook("whsec_test", ts, '{"a":1}', signature, { now: now + 10 * 60_000 })).toBe(false);
  });
});

describe("nextRetryDelay", () => {
  it("backs off and stops after the last attempt", () => {
    expect(nextRetryDelay(1)).toBe(60_000);
    expect(nextRetryDelay(2)).toBe(5 * 60_000);
    expect(nextRetryDelay(MAX_ATTEMPTS - 1)).toBe(12 * 3_600_000);
    expect(nextRetryDelay(MAX_ATTEMPTS)).toBeNull();
  });
});

describe("parseActionChoice", () => {
  const options = [
    { name: "order_status", whenToUse: "orders", parameters: [] },
  ];

  it("reads a JSON choice wrapped in prose", () => {
    const choice = parseActionChoice('Sure: {"action":"order_status","parameters":{"orderNumber":"12"}} done', options);
    expect(choice).toEqual({ action: "order_status", parameters: { orderNumber: "12" }, ask: null });
  });

  it("drops an unknown action name and bad JSON", () => {
    expect(parseActionChoice('{"action":"delete_everything"}', options)?.action).toBeNull();
    expect(parseActionChoice("not json", options)).toBeNull();
  });
});
