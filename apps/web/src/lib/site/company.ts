/**
 * Who runs ChatGrain and how to reach them. Used by the legal pages, the
 * contact page and the footer, so these details are changed in one place.
 *
 * Override with environment variables on the server; the defaults are what
 * the site shows when none are set.
 */
export const company = {
  product: "ChatGrain",
  domain: "chatgrain.com",
  url: process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://chatgrain.com",
  legalName: process.env.NEXT_PUBLIC_COMPANY_LEGAL_NAME?.trim() || "ChatGrain",
  supportEmail: process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() || "support@chatgrain.com",
  privacyEmail: process.env.NEXT_PUBLIC_PRIVACY_EMAIL?.trim() || "privacy@chatgrain.com",
  country: process.env.NEXT_PUBLIC_COMPANY_COUNTRY?.trim() || "Pakistan",
  /** Date the legal pages were last reviewed. */
  legalUpdated: "5 December 2026",
};
