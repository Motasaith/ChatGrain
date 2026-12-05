import { describe, expect, it } from "vitest";
import { clientIp } from "./client-ip";

describe("clientIp", () => {
  it("prefers Cloudflare's header over anything the visitor sent", () => {
    const headers = new Headers({
      "cf-connecting-ip": "203.0.113.7",
      "x-forwarded-for": "1.1.1.1, 203.0.113.7",
    });
    expect(clientIp(headers)).toBe("203.0.113.7");
  });

  it("ignores a forged first X-Forwarded-For entry", () => {
    const headers = new Headers({ "x-forwarded-for": "6.6.6.6, 198.51.100.4" });
    expect(clientIp(headers)).toBe("198.51.100.4");
  });

  it("reads Node's plain header objects too", () => {
    expect(clientIp({ "x-forwarded-for": ["9.9.9.9, 192.0.2.1"] })).toBe("192.0.2.1");
    expect(clientIp({}, "10.0.0.1")).toBe("10.0.0.1");
  });
});
