import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";
import { Logo } from "@/components/logo";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false },
};

/**
 * Most people who land here followed an old or mistyped link from outside,
 * not from the dashboard, so the homepage comes first. "Return to dashboard"
 * alone sent them to a sign-in screen.
 */
export default function NotFound() {
  return (
    <main className="not-found-page">
      <Logo />
      <span><Compass size={29} /></span>
      <p>404</p>
      <h1>That page is not here.</h1>
      <p>The link may be old or mistyped.</p>
      <div className="not-found-actions">
        <Link className="button button-primary" href="/"><ArrowLeft size={15} /> Go to the homepage</Link>
        <Link className="button button-ghost" href="/dashboard">Open dashboard</Link>
      </div>
    </main>
  );
}
