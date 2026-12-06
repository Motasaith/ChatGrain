"use client";

import { Show } from "@clerk/nextjs";
import { SiteProfileMenu } from "@/components/app/profile-menu";
import { useState } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, LoaderCircle, Menu, X } from "lucide-react";
import { Logo } from "@/components/logo";

export const siteLinks: Array<[label: string, href: string]> = [
  ["Features", "/features"],
  ["Pricing", "/pricing"],
  ["Use cases", "/use-cases"],
  ["Docs", "/docs"],
  // "Alternatives" stays in the footer: comparison pages are for search and
  // for people already deciding, not a main destination.
];

/** Spinner swap for links into the dashboard, which renders slowly. */
function NavLinkIcon({ size = 15 }: { size?: number }) {
  const { pending } = useLinkStatus();
  return (
    <span className={`nav-link-icon${pending ? " is-pending" : ""}`} aria-hidden>
      <ArrowRight size={size} />
      <LoaderCircle className="spin" size={size} />
    </span>
  );
}

export function SiteNav() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname() ?? "/";
  const current = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`);

  return (
    <header className="home-nav">
      <div className="home-shell home-nav-inner">
        {/* Logo is itself the link home; wrapping it in another <a> nests
            links, which browsers repair and React then reports as a
            hydration mismatch. */}
        <Logo tagline />
        <nav className="home-nav-links" aria-label="Main navigation">
          {siteLinks.map(([label, href]) => (
            <Link
              key={href}
              href={href}
              aria-current={current(href) ? "page" : undefined}
              className={current(href) ? "is-current" : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="home-nav-actions">
          <Show when="signed-out">
            <Link href="/sign-in" className="home-nav-signin">Sign in</Link>
            <Link href="/sign-up" className="home-nav-primary">
              Start free <NavLinkIcon />
            </Link>
          </Show>
          <Show when="signed-in">
            <Link href="/dashboard" className="home-nav-primary">
              Open dashboard <NavLinkIcon />
            </Link>
            <SiteProfileMenu />
          </Show>
          <button
            type="button"
            className="home-menu-button"
            aria-label={open ? "Close navigation" : "Open navigation"}
            title={open ? "Close navigation" : "Open navigation"}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>
      {open ? (
        <nav className="home-mobile-menu" aria-label="Mobile navigation">
          {siteLinks.map(([label, href]) => (
            <Link key={href} href={href} onClick={() => setOpen(false)}>
              {label}<ArrowRight size={14} />
            </Link>
          ))}
          <Show when="signed-out">
            <Link href="/sign-in" onClick={() => setOpen(false)}>
              Sign in<ArrowRight size={14} />
            </Link>
          </Show>
        </nav>
      ) : null}
    </header>
  );
}
