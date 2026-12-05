import Link from "next/link";
import { Logo } from "@/components/logo";
import { company } from "@/lib/site/company";

const columns: Array<[string, Array<[string, string]>]> = [
  [
    "Product",
    [
      ["Features", "/features"],
      ["Pricing", "/pricing"],
      ["Use cases", "/use-cases"],
      ["Voice calls", "/docs/voice-calls"],
      ["Security", "/security"],
    ],
  ],
  [
    "Resources",
    [
      ["Documentation", "/docs"],
      ["Getting started", "/docs/getting-started"],
      ["Billing and limits", "/docs/billing-and-limits"],
      ["Alternatives", "/alternatives"],
      ["Chatbase alternative", "/alternatives/chatbase"],
    ],
  ],
  [
    "Company",
    [
      ["About", "/about"],
      ["Contact", "/contact"],
      ["Sign in", "/sign-in"],
      ["Create account", "/sign-up"],
    ],
  ],
  [
    "Legal",
    [
      ["Privacy policy", "/privacy"],
      ["Terms of service", "/terms"],
      ["Cookie policy", "/cookies"],
      ["Acceptable use", "/acceptable-use"],
      ["Refund policy", "/refund-policy"],
    ],
  ],
];

export function SiteFooter() {
  return (
    <footer className="home-footer site-footer">
      <div className="home-shell site-footer-grid">
        <div className="site-footer-brand">
          <Logo inverse />
          <p>AI support agents trained on your website and documents, hosted for you.</p>
          <a href={`mailto:${company.supportEmail}`}>{company.supportEmail}</a>
        </div>
        {columns.map(([title, links]) => (
          <div key={title} className="site-footer-col">
            <b>{title}</b>
            {links.map(([label, href]) => (
              <Link key={href} href={href}>{label}</Link>
            ))}
          </div>
        ))}
      </div>
      <div className="home-shell home-footer-base">
        <small>&copy; {new Date().getFullYear()} {company.legalName}. All rights reserved.</small>
        <small>Prices in US dollars. 3 months of every premium feature free on new accounts.</small>
      </div>
    </footer>
  );
}
