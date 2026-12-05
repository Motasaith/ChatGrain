type HeaderSource =
  | Headers
  | Record<string, string | string[] | undefined>;

function read(headers: HeaderSource, name: string) {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The visitor's address, for rate limits.
 *
 * This read the FIRST entry of X-Forwarded-For, which is whatever the client
 * sent: proxies append the address they saw to the end, they do not replace
 * the header. Sending a different made-up address with every request walked
 * straight past every rate limit on the public chat, lead, feedback and voice
 * endpoints.
 *
 * Order of trust: Cloudflare's own header (the site is served through it),
 * then a proxy's X-Real-IP, then the LAST X-Forwarded-For entry, which is the
 * one our own proxy chain added.
 */
export function clientIp(headers: HeaderSource, fallback = "local") {
  const cloudflare = read(headers, "cf-connecting-ip")?.trim();
  if (cloudflare) return cloudflare;
  const realIp = read(headers, "x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = read(headers, "x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return forwarded?.at(-1) || fallback;
}
