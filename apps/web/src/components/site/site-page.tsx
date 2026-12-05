import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SiteNav } from "@/components/site/site-nav";
import { SiteFooter } from "@/components/site/site-footer";
import { HomepageSupport } from "@/components/landing/homepage-support";

/** Frame for every public page: navigation, a page header, content, footer. */
export function SitePage({
  eyebrow,
  title,
  intro,
  children,
  actions,
  wide = false,
}: {
  eyebrow?: string;
  title: string;
  intro?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <main className="home-page site-page">
      <SiteNav />
      <header className="site-hero">
        <div className={`home-shell${wide ? "" : " site-hero-narrow"}`}>
          {eyebrow ? <span className="site-eyebrow">{eyebrow}</span> : null}
          <h1>{title}</h1>
          {intro ? <p>{intro}</p> : null}
          {actions ? <div className="site-hero-actions">{actions}</div> : null}
        </div>
      </header>
      <div className="site-body">{children}</div>
      <CallToAction />
      <SiteFooter />
      <HomepageSupport agentId={process.env.DOCENT_SITE_AGENT_ID} />
    </main>
  );
}

export function CallToAction() {
  return (
    <section className="home-final">
      <div className="home-shell home-final-card">
        <div>
          <h2>Answer your customers in minutes, not tickets.</h2>
          <p>Every new account gets all premium features free for 3 months. No card needed.</p>
        </div>
        <Link href="/sign-up" className="home-final-button">
          Start free <ArrowRight size={17} />
        </Link>
      </div>
    </section>
  );
}

export function PrimaryButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="site-button site-button-primary">
      {children} <ArrowRight size={16} />
    </Link>
  );
}

export function SecondaryButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="site-button site-button-secondary">
      {children}
    </Link>
  );
}
