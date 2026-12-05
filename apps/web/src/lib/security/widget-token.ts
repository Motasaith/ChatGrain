import "server-only";

import { jwtVerify, SignJWT } from "jose";
import { AppError } from "@/lib/http/errors";

function signingKey() {
  const secret =
    process.env.WIDGET_SIGNING_SECRET ??
    (process.env.NODE_ENV === "development"
      ? "docent-development-widget-secret-change-before-deploying"
      : "");
  if (secret.length < 32) {
    throw new AppError(
      "WIDGET_SECRET_MISSING",
      "Set WIDGET_SIGNING_SECRET to at least 32 random characters.",
      503,
    );
  }
  return new TextEncoder().encode(secret);
}

export function normalizeHost(value: string) {
  // The wildcard is stripped before parsing. URL() accepts "*" in a hostname,
  // so "*.example.com" used to come back unchanged and the suffix check below
  // compared against ".*.example.com": every wildcard entry matched nothing
  // and the customer's widget was refused on every page it was meant for.
  const input = value.trim().toLowerCase().replace(/^\*\./, "");
  if (!input) return "";
  try {
    return new URL(input.includes("://") ? input : `https://${input}`).hostname;
  } catch {
    return input.replace(/^\*\./, "");
  }
}

export function domainAllowed(host: string, allowedDomains: string[]) {
  const normalizedHost = normalizeHost(host);
  return allowedDomains.some((entry) => {
    const normalizedEntry = normalizeHost(entry);
    return (
      normalizedHost === normalizedEntry ||
      (entry.trim().startsWith("*.") &&
        normalizedHost.endsWith(`.${normalizedEntry}`))
    );
  });
}

/**
 * The domains a new chatbot accepts by default: the site it was trained on,
 * with and without subdomains (so both example.com and www.example.com work).
 *
 * An empty list means "any website", which let anyone paste a customer's
 * embed code into their own site and spend that customer's replies.
 */
export function defaultAllowedDomains(siteUrl: URL) {
  const base = siteUrl.hostname.toLowerCase().replace(/^www\./, "");
  return [base, `*.${base}`];
}

export async function createWidgetToken(agentId: string, host: string) {
  return new SignJWT({ agentId, host: normalizeHost(host) })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("docent-widget")
    .setIssuedAt()
    .setExpirationTime("2h")
    .sign(signingKey());
}

export async function verifyWidgetToken(token: string, agentId: string) {
  try {
    const { payload } = await jwtVerify(token, signingKey(), {
      issuer: "docent-widget",
      algorithms: ["HS256"],
    });
    if (payload.agentId !== agentId || typeof payload.host !== "string") {
      throw new Error("Token does not match the agent.");
    }
    return { host: payload.host };
  } catch {
    throw new AppError(
      "INVALID_WIDGET_TOKEN",
      "This widget session is invalid or expired.",
      403,
    );
  }
}
