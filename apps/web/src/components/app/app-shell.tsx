"use client";

import Link from "next/link";
import { CommandPalette } from "@/components/app/command-palette";
import { DashboardTabs } from "@/components/app/dashboard-tabs";
import { SystemStatus } from "@/components/app/system-status";
import { OperatorPresence } from "@/components/app/operator-presence";
import { MobileMoreMenu, ProfileMenu } from "@/components/app/profile-menu";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Bell,
  Bot,
  Boxes,
  Braces,
  CircleHelp,
  ContactRound,
  Inbox,
  LayoutDashboard,
  Plus,
  Plug,
  Settings,
  Shield,
  TicketCheck,
} from "lucide-react";
import { Logo } from "@/components/logo";

const navigation = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/dashboard/agents", label: "Agents", icon: Bot },
  { href: "/dashboard/activity", label: "Activity", icon: Inbox },
  { href: "/dashboard/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/dashboard/leads", label: "Leads", icon: ContactRound },
  { href: "/dashboard/tickets", label: "Tickets", icon: TicketCheck },
];

const buildNavigation = [
  { href: "/dashboard/actions", label: "Actions", icon: Braces },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
];

// Platform internals: which database, which model provider, raw API routes.
// Useful to whoever runs ChatGrain, meaningless or worse to a customer, so
// they sit with Administration. The pages check the role too.
const systemNavigation = [
  { href: "/dashboard/admin", label: "Administration", icon: Shield },
  { href: "/dashboard/integrations", label: "Integrations", icon: Plug },
  { href: "/dashboard/api", label: "Developer API", icon: Boxes },
];

const mobileMoreLinks = [
  { href: "/dashboard/leads", label: "Leads" },
  { href: "/dashboard/tickets", label: "Tickets" },
  { href: "/dashboard/actions", label: "Actions" },
  { href: "/dashboard/settings", label: "Workspace settings" },
  { href: "/dashboard/account", label: "Account" },
  { href: "/dashboard/billing", label: "Plan and usage" },
  { href: "/dashboard/docs", label: "Help and guides" },
];

export function AppShell({
  children,
  identity,
  clerkEnabled,
  pendingHandoffs,
  usageAlert,
}: {
  children: React.ReactNode;
  identity: {
    name: string;
    email: string;
    isAdmin: boolean;
    workspaceName: string;
  };
  clerkEnabled: boolean;
  pendingHandoffs: number;
  usageAlert?: { level: "warning" | "full"; message: string } | null;
}) {
  const pathname = usePathname();

  return (
    <div className="app-layout">
      <aside className="app-sidebar">
        <div className="sidebar-logo">
          <Logo inverse />
        </div>
      {/* A label, not a button.
          This was a <button> with a chevron and no handler - it promised a
          workspace switcher that does not exist, and the plan beneath the name
          was the word "Community" hard-coded regardless of the actual plan.
          The name itself is worth keeping and is the one part that was true:
          it says whose data is on screen, which matters most when an
          administrator is impersonating somebody. */}
        <div className="workspace-identity">
          <span className="workspace-avatar">
            {identity.workspaceName.slice(0, 1).toUpperCase()}
          </span>
          <b>{identity.workspaceName}</b>
        </div>

        <nav className="sidebar-nav" aria-label="Product">
          <span className="sidebar-section-label">Workspace</span>
          {navigation.map((item) => (
            <Link
              className={
                pathname === item.href ||
                (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`))
                  ? "active"
                  : ""
              }
              key={item.href}
              href={item.href}
            >
              <item.icon size={17} />
              {item.label}
              {item.href === "/dashboard/activity" && pendingHandoffs > 0 ? (
                <em className="sidebar-count">
                  {pendingHandoffs > 99 ? "99+" : pendingHandoffs}
                </em>
              ) : null}
            </Link>
          ))}
          <span className="sidebar-section-label">Configure</span>
          {buildNavigation.map((item) => (
            <Link
              className={
                pathname === item.href || pathname.startsWith(`${item.href}/`)
                  ? "active"
                  : ""
              }
              key={item.href}
              href={item.href}
            >
              <item.icon size={17} />
              {item.label}
            </Link>
          ))}
          {identity.isAdmin ? (
            <>
              <span className="sidebar-section-label">System</span>
              {systemNavigation.map((item) => (
                <Link
                  className={
                    pathname === item.href ||
                    pathname.startsWith(`${item.href}/`)
                      ? "active"
                      : ""
                  }
                  key={item.href}
                  href={item.href}
                >
                  <item.icon size={17} />
                  {item.label}
                </Link>
              ))}
            </>
          ) : null}
        </nav>

        {/* The "Local stack - Postgres · Worker · Local embeddings" panel was
            here. Every word of it was hard-coded, and on this installation
            every word was wrong: embeddings come from Cloudflare and generation
            from Groq. A status panel that cannot be wrong about the thing it
            reports is worth having; one that never reads anything is furniture
            that lies. The real figures are on the admin dashboard, which does
            read them. */}

        <ProfileMenu
          identity={{ name: identity.name, email: identity.email }}
          clerkEnabled={clerkEnabled}
        />
      </aside>

      <div className="app-main">
        <header className="app-header">
          <CommandPalette />
          <div className="app-header-actions">
            <Link
              className="header-notification"
              href="/dashboard/activity"
              aria-label={`${pendingHandoffs} pending handoff requests`}
            >
              <Bell size={18} />
              {pendingHandoffs > 0 ? (
                <i>{pendingHandoffs > 99 ? "99+" : pendingHandoffs}</i>
              ) : null}
            </Link>
            <Link href="/dashboard/docs" aria-label="Documentation">
              <CircleHelp size={18} />
            </Link>
            {/* Lists the platform's own services; a customer can do nothing
                with "worker: stale" except worry. */}
            {identity.isAdmin ? <SystemStatus /> : null}
            <Link className="header-build-button" href="/dashboard/agents/new">
              <Plus size={15} />
              <span className="button-label">New agent</span>
            </Link>
          </div>
        </header>
        <OperatorPresence />
        <DashboardTabs />
        {usageAlert && pathname !== "/dashboard/billing" ? (
          <div
            className={`usage-banner${usageAlert.level === "full" ? " is-full" : ""}`}
            role="status"
          >
            <span>{usageAlert.message}</span>
            <Link href="/dashboard/billing">See plan and usage</Link>
          </div>
        ) : null}
        <div className="app-page">{children}</div>
      </div>

      <nav className="mobile-app-nav" aria-label="Mobile navigation">
        {navigation.slice(0, 4).map((item) => (
          <Link
            className={
              pathname === item.href ||
              (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`))
                ? "active"
                : ""
            }
            key={item.href}
            href={item.href}
          >
            <item.icon size={19} />
            <span>{item.label}</span>
          </Link>
        ))}
        <MobileMoreMenu
          clerkEnabled={clerkEnabled}
          active={mobileMoreLinks.some(
            (link) =>
              pathname === link.href || pathname.startsWith(`${link.href}/`),
          )}
          links={mobileMoreLinks}
        />
      </nav>
    </div>
  );
}
