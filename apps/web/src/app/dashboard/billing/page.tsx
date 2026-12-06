import Link from "next/link";
import { Bot, Check, FileText, MessageSquareText, UsersRound } from "lucide-react";
import { getWorkspaceContext } from "@/lib/auth/workspace";
import { workspaceUsage, type UsageMeter } from "@/lib/billing/usage";
import { company } from "@/lib/site/company";
import { plans } from "@/lib/site/pricing";

function daysUntil(date: Date) {
  return Math.max(0, Math.ceil((date.getTime() - Date.now()) / 86_400_000));
}

export default async function BillingPage() {
  const context = await getWorkspaceContext();
  const usage = await workspaceUsage(context.workspaceId);
  const upgradeHref = `mailto:${company.supportEmail}?subject=${encodeURIComponent(
    `Plan change for ${context.workspaceName}`,
  )}`;
  const resetsOn = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1),
  ).toLocaleDateString(undefined, { day: "numeric", month: "long", timeZone: "UTC" });

  return (
    <>
      <div className="page-heading">
        <div>
          <span className="page-eyebrow">Plan and usage</span>
          <h1>
            {usage.plan.name} plan
            {usage.trialActive ? " (free trial)" : ""}
          </h1>
          <p>
            {usage.trialActive && usage.trialEndsAt
              ? `Your trial includes everything in Scale. It ends in ${daysUntil(usage.trialEndsAt)} days, on ${usage.trialEndsAt.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}, then you continue on ${usage.basePlan.name} unless you choose a plan. Nothing is deleted.`
              : `Monthly allowances reset on ${resetsOn}. Nothing is ever charged automatically for going over.`}
          </p>
        </div>
      </div>

      <div className="usage-grid">
        <Meter
          icon={MessageSquareText}
          label="AI replies this month"
          meter={usage.replies}
          note={
            usage.replies.reached
              ? "Limit reached. Visitors are offered the contact form instead of AI answers until the allowance resets."
              : `Resets on ${resetsOn}. Greetings, pinned answers and your own tests are not counted.`
          }
        />
        <Meter
          icon={Bot}
          label="Chatbots"
          meter={usage.chatbots}
          note={
            usage.chatbots.reached
              ? "At your limit. Existing chatbots keep working; delete one or upgrade to add another."
              : "Across your whole workspace."
          }
        />
        <Meter
          icon={FileText}
          label="Content units"
          meter={usage.contentUnits}
          note="One unit is up to 2,500 characters of a page. A typical web page is one unit."
        />
        <Meter
          icon={UsersRound}
          label="Team members"
          meter={usage.members}
          note="Team invitations are coming soon."
        />
      </div>

      <section className="data-card plan-compare">
        <div className="data-toolbar">
          <span>Plans</span>
          <Link href="/pricing" target="_blank">Full comparison</Link>
        </div>
        <div className="plan-compare-grid">
          {plans.map((plan) => {
            const current = plan.id === usage.basePlan.id;
            // During the trial the customer is using Scale, and lands on their
            // own plan afterwards. Marking only the base plan read as if the
            // trial they were told about did not exist.
            const onTrialNow = usage.trialActive && plan.id === usage.plan.id;
            return (
              <article key={plan.id} className={current || onTrialNow ? "is-current" : ""}>
                <header>
                  <b>{plan.name}</b>
                  <strong>
                    ${plan.monthly}
                    <small>/month</small>
                  </strong>
                </header>
                <ul>
                  <li><Check size={13} /> {plan.replies.toLocaleString()} AI replies a month</li>
                  <li><Check size={13} /> {plan.chatbots} chatbot{plan.chatbots === 1 ? "" : "s"}</li>
                  <li><Check size={13} /> {plan.contentUnits.toLocaleString()} content units</li>
                  <li><Check size={13} /> Auto sync: {plan.autoSync}</li>
                  {plan.removeBranding ? <li><Check size={13} /> No &ldquo;Powered by&rdquo; badge</li> : null}
                </ul>
                {onTrialNow ? (
                  <span className="plan-current-label">On your free trial</span>
                ) : current ? (
                  <span className="plan-current-label">
                    {usage.trialActive ? "Your plan after the trial" : "Your plan"}
                  </span>
                ) : (
                  <a className="app-secondary-button" href={upgradeHref}>
                    {plan.monthly > usage.basePlan.monthly ? "Upgrade" : "Switch"} to {plan.name}
                  </a>
                )}
              </article>
            );
          })}
        </div>
        <p className="plan-compare-note">
          Online checkout is on its way. Until then, plan changes are made by
          our team: email <a href={upgradeHref}>{company.supportEmail}</a> and
          it is done within one working day.
        </p>
      </section>
    </>
  );
}

function Meter({
  icon: Icon,
  label,
  meter,
  note,
}: {
  icon: typeof Bot;
  label: string;
  meter: UsageMeter;
  note: string;
}) {
  const tone = meter.reached ? "is-full" : meter.warning ? "is-warning" : "";
  return (
    <article className={`usage-card ${tone}`}>
      <div>
        <span>{label}</span>
        <Icon size={16} />
      </div>
      <strong>
        {meter.used.toLocaleString()}
        <small> / {meter.limit.toLocaleString()}</small>
      </strong>
      <div
        className="usage-bar"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={meter.limit}
        aria-valuenow={Math.min(meter.used, meter.limit)}
      >
        <span style={{ width: `${Math.round(meter.share * 100)}%` }} />
      </div>
      <small>{note}</small>
    </article>
  );
}
