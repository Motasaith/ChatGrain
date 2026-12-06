import { CRAWLER_USER_AGENT } from "@/lib/crawl/user-agent";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import { normalizeUrlInput } from "./normalize-url";
import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { Agent } from "undici";
import { CookieJar } from "tough-cookie";
import { AppError } from "@/lib/http/errors";

/**
 * Addresses a fetch on a customer's behalf must never reach: this server and
 * its neighbours, not the public internet.
 *
 * Customers choose the URLs (a site to crawl, a webhook, their own API), so an
 * attacker can sign up and point one at anything. Without this list they could
 * read services that listen only inside the server, such as the app itself on
 * 127.0.0.1:5000, or a cloud metadata endpoint.
 */
const BLOCKED_RANGES: Array<[string, number, "ipv4" | "ipv6"]> = [
  ["0.0.0.0", 8, "ipv4"], // "this network"
  ["10.0.0.0", 8, "ipv4"],
  ["100.64.0.0", 10, "ipv4"], // carrier-grade NAT
  ["127.0.0.0", 8, "ipv4"],
  ["169.254.0.0", 16, "ipv4"], // link-local, cloud metadata
  ["172.16.0.0", 12, "ipv4"],
  ["192.0.0.0", 24, "ipv4"],
  ["192.0.2.0", 24, "ipv4"],
  ["192.88.99.0", 24, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["198.18.0.0", 15, "ipv4"], // benchmarking
  ["198.51.100.0", 24, "ipv4"],
  ["203.0.113.0", 24, "ipv4"],
  ["224.0.0.0", 3, "ipv4"], // multicast, reserved, broadcast
  ["::", 96, "ipv6"], // unspecified, loopback, IPv4-compatible
  ["64:ff9b::", 96, "ipv6"], // NAT64, which can embed a private IPv4
  ["64:ff9b:1::", 48, "ipv6"],
  ["100::", 64, "ipv6"],
  ["2001::", 32, "ipv6"], // Teredo
  ["2001:db8::", 32, "ipv6"],
  ["2002::", 16, "ipv6"], // 6to4, which can embed a private IPv4
  ["fc00::", 7, "ipv6"], // unique local
  ["fe80::", 10, "ipv6"], // link-local
  ["fec0::", 10, "ipv6"],
  ["ff00::", 8, "ipv6"], // multicast
];

let blockList: BlockList | null = null;

/**
 * Built once per process. Also blocks every address of this machine, so a
 * request to the server's own public IP cannot get past the firewall from
 * the inside, plus any in FETCH_BLOCKED_IPS (comma separated) for an address
 * the machine does not see on its interfaces, such as one behind NAT.
 */
function blockedAddresses() {
  if (blockList) return blockList;
  const list = new BlockList();
  for (const [network, prefix, type] of BLOCKED_RANGES) list.addSubnet(network, prefix, type);
  const own = Object.values(networkInterfaces())
    .flat()
    .map((entry) => entry?.address.split("%")[0])
    .filter(Boolean) as string[];
  const extra = (process.env.FETCH_BLOCKED_IPS ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  for (const address of [...own, ...extra]) {
    const family = isIP(address);
    if (family) list.addAddress(address, family === 4 ? "ipv4" : "ipv6");
  }
  blockList = list;
  return list;
}

/** The eight 16-bit groups of an IPv6 address, or null if it is not one. */
function ipv6Groups(address: string): number[] | null {
  let text = address;
  const tail: number[] = [];
  const dotted = text.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (isIP(dotted[2]) !== 4) return null;
    const [a, b, c, d] = dotted[2].split(".").map(Number);
    tail.push((a << 8) | b, (c << 8) | d);
    text = dotted[1];
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) => (part ? part.split(":").filter((group) => group !== "").map((group) => parseInt(group, 16)) : []);
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const known = head.length + rest.length + tail.length;
  if (known > 8 || (halves.length === 1 && known !== 8)) return null;
  const groups = [...head, ...Array(8 - known).fill(0), ...rest, ...tail];
  return groups.some((group) => Number.isNaN(group) || group < 0 || group > 0xffff) ? null : groups;
}

/**
 * Whether an address is one a customer's URL must not reach. IPv4-mapped IPv6
 * (::ffff:127.0.0.1, which a URL turns into ::ffff:7f00:1) is checked as the
 * IPv4 address it carries.
 */
export function isBlockedAddress(raw: string) {
  const address = raw.toLowerCase().split("%")[0].replace(/^\[|\]$/g, "");
  const family = isIP(address);
  if (family === 4) return blockedAddresses().check(address, "ipv4");
  if (family !== 6) return true;
  const groups = ipv6Groups(address);
  if (!groups) return true;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const v4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
    return blockedAddresses().check(v4, "ipv4");
  }
  return blockedAddresses().check(address, "ipv6");
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * The DNS lookup used when the connection is actually opened.
 *
 * validatePublicUrl checks the address before the request, but fetch used to
 * look the name up again to connect. A hostile DNS server can answer the
 * first lookup with a public address and the second with 127.0.0.1 (DNS
 * rebinding), so the check passed and the request reached this server. The
 * check now runs on the very addresses the socket connects to.
 */
export function guardedLookup(hostname: string, options: Record<string, unknown> | undefined, callback: LookupCallback) {
  dnsLookup(hostname, { ...(options ?? {}), all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    if (!addresses.length || addresses.some((entry) => isBlockedAddress(entry.address))) {
      const blocked = new Error("Private and local network URLs are not allowed.") as NodeJS.ErrnoException;
      blocked.code = "PRIVATE_URL_BLOCKED";
      return callback(blocked, "", 0);
    }
    if (options?.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

let publicAgent: Agent | null = null;

/** The connection pool for customer-chosen URLs; it only connects to public addresses. */
function publicDispatcher() {
  publicAgent ??= new Agent({ connect: { lookup: guardedLookup as never } });
  return publicAgent;
}

export async function validatePublicUrl(
  value: string,
  { allowPrivate = false }: { allowPrivate?: boolean } = {},
) {
  let url: URL;
  try {
    // Normalised here rather than in each form, so every entry point - the
    // studio, the hero field, the API - accepts a bare domain identically.
    url = new URL(normalizeUrlInput(value));
  } catch {
    throw new AppError("INVALID_URL", "Enter a valid URL.", 422);
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new AppError(
      "UNSUPPORTED_PROTOCOL",
      "Only HTTP and HTTPS URLs are supported.",
      422,
    );
  }
  if (url.username || url.password) {
    throw new AppError(
      "URL_CREDENTIALS_BLOCKED",
      "URLs with embedded credentials are not allowed.",
      422,
    );
  }
  // An IPv6 literal keeps its brackets in url.hostname ("[::1]").
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const records = await lookup(host, { all: true, verbatim: true });
  if (
    !records.length ||
    (!allowPrivate &&
      records.some((record) => isBlockedAddress(record.address)))
  ) {
    throw new AppError(
      "PRIVATE_URL_BLOCKED",
      "Private and local network URLs are not allowed.",
      422,
    );
  }
  url.hash = "";
  return url;
}

type SafeFetchInit = RequestInit & {
  timeoutMs?: number;
  maxBytes?: number;
  allowPrivate?: boolean;
};

export type SafeFetcher = (
  input: string | URL,
  init?: SafeFetchInit,
) => Promise<{ response: Response; finalUrl: URL }>;

async function fetchWithRedirects(
  input: string | URL,
  init: SafeFetchInit,
  cookieJar: CookieJar,
  redirectCount = 0,
): Promise<{ response: Response; finalUrl: URL }> {
  if (redirectCount > 5) {
    throw new AppError("TOO_MANY_REDIRECTS", "Too many redirects.", 422);
  }
  const {
    timeoutMs = 15_000,
    maxBytes = 3_000_000,
    allowPrivate = false,
    headers: customHeaders,
    ...fetchInit
  } = init;
  const url = await validatePublicUrl(String(input), { allowPrivate });
  const headers = new Headers({
    "user-agent": CRAWLER_USER_AGENT,
    accept:
      "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.1",
  });
  new Headers(customHeaders).forEach((value, key) => {
    headers.set(key, value);
  });
  const cookieHeader = await cookieJar.getCookieString(url.href);
  if (cookieHeader) {
    const existingCookieHeader = headers.get("cookie");
    headers.set(
      "cookie",
      existingCookieHeader
        ? `${existingCookieHeader}; ${cookieHeader}`
        : cookieHeader,
    );
  }
  let response: Response;
  try {
    response = await fetch(url, {
      ...fetchInit,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers,
      // Connect only to addresses checked at connect time (see guardedLookup).
      ...(allowPrivate ? {} : { dispatcher: publicDispatcher() }),
    } as RequestInit);
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    if (cause?.code === "PRIVATE_URL_BLOCKED") {
      throw new AppError("PRIVATE_URL_BLOCKED", "Private and local network URLs are not allowed.", 422);
    }
    throw error;
  }
  for (const setCookie of response.headers.getSetCookie()) {
    await cookieJar.setCookie(setCookie, url.href, { ignoreError: true });
  }
  if (
    response.status >= 300 &&
    response.status < 400 &&
    response.headers.has("location")
  ) {
    return fetchWithRedirects(
      new URL(response.headers.get("location")!, url),
      init,
      cookieJar,
      redirectCount + 1,
    );
  }
  const declaredSize = Number(response.headers.get("content-length") ?? 0);
  if (declaredSize > maxBytes) {
    throw new AppError(
      "REMOTE_CONTENT_TOO_LARGE",
      `The remote page exceeds the ${Math.round(maxBytes / 1_000_000)} MB limit.`,
      413,
    );
  }
  if (!response.body) return { response, finalUrl: url };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw new AppError(
        "REMOTE_CONTENT_TOO_LARGE",
        `The remote page exceeds the ${Math.round(maxBytes / 1_000_000)} MB limit.`,
        413,
      );
    }
    chunks.push(value);
  }
  // A body that arrived short is the dangerous failure, because nothing
  // downstream can tell. Extraction happily produces text from half a page and
  // indexes it as though it were whole, so the corpus quietly holds a
  // truncated version of a page that no checkpoint or retry will ever notice.
  //
  // Only checked for an unencoded body: with compression the header describes
  // the compressed size while `received` counts the decompressed bytes, so the
  // two are not comparable and a mismatch means nothing.
  const encoding = (response.headers.get("content-encoding") ?? "").toLowerCase();
  const unencoded = !encoding || encoding === "identity";
  if (unencoded && declaredSize > 0 && received < declaredSize) {
    throw new AppError(
      "REMOTE_CONTENT_TRUNCATED",
      `The remote server sent ${received} of the ${declaredSize} bytes it promised, ` +
        "so the page arrived incomplete and was not indexed.",
      502,
    );
  }

  const body = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return {
    response: new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    }),
    finalUrl: url,
  };
}

export async function safeFetch(
  input: string | URL,
  init: SafeFetchInit = {},
): Promise<{ response: Response; finalUrl: URL }> {
  return fetchWithRedirects(input, init, new CookieJar());
}

export function createSafeFetcher({
  allowPrivate = false,
}: { allowPrivate?: boolean } = {}): SafeFetcher {
  const cookieJar = new CookieJar();
  return (input, init = {}) =>
    fetchWithRedirects(
      input,
      { ...init, allowPrivate },
      cookieJar,
    );
}
