import type { Metadata } from "next";
import { connection } from "next/server";
import { and, count, eq, notInArray } from "drizzle-orm";
import { AppShell } from "@/components/app/app-shell";
import { ImpersonationBanner } from "@/components/app/impersonation-banner";
import { MaintenancePage } from "@/components/app/maintenance-page";
import { getMaintenanceState } from "@/lib/admin/maintenance-mode";
import { canDiagnoseRole } from "@/lib/auth/roles";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { db } from "@/lib/db/client";
import { agents, conversations } from "@/lib/db/schema";
import { NON_VISITOR_CHANNELS } from "@/lib/chat/sandbox";
import { workspaceUsage, type WorkspaceUsage } from "@/lib/billing/usage";

export const metadata: Metadata = {
  title: "Dashboard",
};

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await connection();
  if (process.env.AUTH_PROVIDER === "clerk") {
    const { auth } = await import("@clerk/nextjs/server");
    const authentication = await auth();
    if (!authentication.isAuthenticated) {
      return authentication.redirectToSignIn();
    }
  }
  const context = await getWorkspaceContext();
  // Administrators are exempt: they are the ones doing the maintenance, and
  // the switch to end it lives inside the dashboard it closes.
  if (!context.isAdmin) {
    const maintenance = await getMaintenanceState();
    if (maintenance.enabled) {
      return <MaintenancePage message={maintenance.message} />;
    }
  }
  const [handoffs] = await db
    .select({ count: count(conversations.id) })
    .from(conversations)
    .innerJoin(agents, eq(agents.id, conversations.agentId))
    .where(
      and(
        eq(agents.workspaceId, context.workspaceId),
        eq(conversations.status, "escalated"),
        notInArray(conversations.channel, NON_VISITOR_CHANNELS),
      ),
    );
  // Outside AppShell, above everything. Whose data is on screen is not a
  // detail of the dashboard; it is the first thing to know about the page, and
  // it has to survive whatever the page below decides to render.
  const acting = context.impersonating;
  const usage = await workspaceUsage(context.workspaceId).catch(() => null);
  return (
    <>
      {acting ? (
        <ImpersonationBanner
          mode={acting.mode}
          expiresAt={acting.expiresAt}
          workspaceName={acting.workspaceName}
        />
      ) : null}
      <AppShell
        identity={{
          name: context.name,
          email: context.email,
          isAdmin: context.isAdmin,
          canDiagnose: canDiagnoseRole(context.platformRole),
          workspaceName: context.workspaceName,
        }}
        clerkEnabled={process.env.AUTH_PROVIDER === "clerk"}
        pendingHandoffs={handoffs?.count ?? 0}
        usageAlert={usage ? usageAlert(usage) : null}
      >
        {children}
      </AppShell>
    </>
  );
}

/**
 * The one usage warning worth interrupting every page for, or null.
 *
 * Replies matter most: at 100% visitors stop getting AI answers. The others
 * only block new additions, so they are mentioned only when nothing more
 * urgent is.
 */
function usageAlert(usage: WorkspaceUsage) {
  const meters = [
    ["AI replies", usage.replies],
    ["chatbots", usage.chatbots],
    ["content units", usage.contentUnits],
  ] as const;
  const full = meters.find(([, meter]) => meter.reached);
  if (full) {
    const [label] = full;
    return {
      level: "full" as const,
      message:
        label === "AI replies"
          ? "You have used all of this month's AI replies. Visitors are being offered the contact form instead of answers."
          : `You have reached your plan's ${label} limit. Everything keeps working, but you cannot add more.`,
    };
  }
  const near = meters.find(([, meter]) => meter.warning);
  if (near) {
    const [label, meter] = near;
    return {
      level: "warning" as const,
      message: `You have used ${Math.round(meter.share * 100)}% of your plan's ${label}.`,
    };
  }
  return null;
}
