import { describe, expect, it, vi } from "vitest";

/**
 * DNS rebinding: the name passes the check with a public address, then
 * resolves to 127.0.0.1 when the connection is opened. Real fetch, real
 * undici agent; only DNS is faked.
 */
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));
vi.mock("node:dns", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns")>();
  const lookup = (_host: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) =>
    options?.all ? callback(null, [{ address: "127.0.0.1", family: 4 }]) : callback(null, "127.0.0.1", 4);
  return { ...actual, default: { ...actual, lookup }, lookup };
});

import { safeFetch } from "./public-url";

describe("safeFetch and DNS rebinding", () => {
  it("refuses to connect when the name now points at this machine", async () => {
    await expect(safeFetch("http://rebind.example.com:5000/", { timeoutMs: 5_000 })).rejects.toMatchObject({
      code: "PRIVATE_URL_BLOCKED",
    });
  });
});
