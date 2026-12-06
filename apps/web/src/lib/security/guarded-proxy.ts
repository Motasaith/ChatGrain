import { createServer, request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { connect, isIP, type AddressInfo, type Socket } from "node:net";
import { guardedLookup, isBlockedAddress } from "./public-url";

/**
 * A local HTTP proxy that only connects to public addresses, for the crawler's
 * headless browser.
 *
 * The browser's own request filter (Playwright's route) is not enough on its
 * own: it sees only the first URL of a redirect chain, it never sees
 * WebSockets, and Chromium resolves names itself after the filter has checked
 * them, so a hostile DNS server can answer the check with a public address
 * and the browser with 127.0.0.1. With every request going through this proxy,
 * the address is checked at the moment each connection is opened, whatever
 * started it.
 *
 * It listens on 127.0.0.1 on a random port. Another local process could use
 * it too, but it only ever reaches what anyone on the internet can.
 */

const HOP_BY_HOP = ["connection", "keep-alive", "proxy-connection", "proxy-authorization", "proxy-authenticate", "te", "trailer", "upgrade"];

function withoutHopHeaders(headers: IncomingHttpHeaders) {
  const copy: IncomingHttpHeaders = { ...headers };
  for (const name of HOP_BY_HOP) delete copy[name];
  return copy;
}

/** "example.com:443" or "[2001:db8::1]:443" into host and port. */
export function parseAuthority(authority: string): { host: string; port: number } | null {
  const match = authority.match(/^\[([^\]]+)\]:(\d+)$/) ?? authority.match(/^([^:]+):(\d+)$/);
  if (!match) return null;
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { host: match[1].toLowerCase(), port };
}

/** An IP literal skips the lookup, so it is checked here instead. */
function literalBlocked(host: string) {
  return isIP(host) !== 0 && isBlockedAddress(host);
}

function refuse(socket: Socket, status = "403 Forbidden") {
  if (!socket.destroyed) socket.end(`HTTP/1.1 ${status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
}

export type GuardedProxy = { url: string; close: () => Promise<void> };

export async function startGuardedProxy(): Promise<GuardedProxy> {
  const sockets = new Set<Socket>();
  const server = createServer((request, response) => {
    // Plain http:// through a proxy arrives in absolute form.
    let target: URL;
    try {
      target = new URL(request.url ?? "");
    } catch {
      response.writeHead(400).end();
      return;
    }
    const host = target.hostname.replace(/^\[|\]$/g, "");
    if (target.protocol !== "http:" || literalBlocked(host)) {
      response.writeHead(403).end();
      return;
    }
    const upstream = httpRequest(
      {
        host,
        port: target.port || 80,
        method: request.method,
        path: `${target.pathname}${target.search}`,
        headers: withoutHopHeaders(request.headers),
        lookup: guardedLookup as never,
        timeout: 30_000,
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, withoutHopHeaders(answer.headers));
        answer.pipe(response);
      },
    );
    upstream.on("timeout", () => upstream.destroy(new Error("Upstream timed out")));
    upstream.on("error", () => {
      if (!response.headersSent) response.writeHead(403);
      response.end();
    });
    request.pipe(upstream);
  });

  // https:// and WebSockets arrive as CONNECT tunnels.
  server.on("connect", (request, client: Socket, head: Buffer) => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => client.destroy());
    const authority = parseAuthority(request.url ?? "");
    if (!authority || literalBlocked(authority.host)) return refuse(client);
    let established = false;
    const upstream = connect({ host: authority.host, port: authority.port, lookup: guardedLookup as never });
    sockets.add(upstream);
    upstream.on("close", () => sockets.delete(upstream));
    upstream.setTimeout(60_000, () => upstream.destroy());
    upstream.once("connect", () => {
      established = true;
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => {
      if (established) client.destroy();
      else refuse(client);
    });
    client.on("close", () => upstream.destroy());
  });

  // Anything else that tries to upgrade a plain connection is refused.
  server.on("upgrade", (_request, socket: Socket) => refuse(socket));

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
