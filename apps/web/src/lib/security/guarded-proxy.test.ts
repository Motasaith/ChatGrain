import { connect } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/** Every name resolves to 127.0.0.1 when connecting, as in DNS rebinding. */
vi.mock("node:dns", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns")>();
  const lookup = (_host: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) =>
    options?.all ? callback(null, [{ address: "127.0.0.1", family: 4 }]) : callback(null, "127.0.0.1", 4);
  return { ...actual, default: { ...actual, lookup }, lookup };
});

import { parseAuthority, startGuardedProxy, type GuardedProxy } from "./guarded-proxy";

let proxy: GuardedProxy;
beforeAll(async () => {
  proxy = await startGuardedProxy();
});
afterAll(async () => {
  await proxy.close();
});

/** Sends raw bytes to the proxy and returns its first status line. */
function ask(raw: string) {
  const { port } = new URL(proxy.url);
  return new Promise<string>((resolve, reject) => {
    const socket = connect(Number(port), "127.0.0.1", () => socket.write(raw));
    socket.setTimeout(5_000, () => reject(new Error("timeout")));
    socket.once("data", (data) => {
      resolve(data.toString().split("\r\n")[0]);
      socket.destroy();
    });
    socket.on("error", reject);
  });
}

describe("guarded proxy", () => {
  it("parses CONNECT targets", () => {
    expect(parseAuthority("example.com:443")).toEqual({ host: "example.com", port: 443 });
    expect(parseAuthority("[::1]:8080")).toEqual({ host: "::1", port: 8080 });
    expect(parseAuthority("example.com")).toBeNull();
    expect(parseAuthority("example.com:99999")).toBeNull();
  });

  it("refuses a tunnel to a loopback literal", async () => {
    expect(await ask("CONNECT 127.0.0.1:5000 HTTP/1.1\r\nHost: 127.0.0.1:5000\r\n\r\n")).toContain("403");
    expect(await ask("CONNECT [::ffff:7f00:1]:5000 HTTP/1.1\r\nHost: x\r\n\r\n")).toContain("403");
  });

  it("refuses a tunnel to a name that resolves to loopback", async () => {
    expect(await ask("CONNECT rebind.example.com:443 HTTP/1.1\r\nHost: rebind.example.com:443\r\n\r\n")).toContain("403");
  });

  it("refuses plain http to a name that resolves to loopback", async () => {
    expect(await ask("GET http://rebind.example.com:5000/ HTTP/1.1\r\nHost: rebind.example.com:5000\r\n\r\n")).toContain("403");
  });

  it("refuses requests that are not proxy requests", async () => {
    expect(await ask("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n")).toMatch(/40[03]/);
  });
});
