import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  BookOpenCheck,
  Bot,
  Check,
  Database,
  Globe2,
  Inbox,
  MessageSquareText,
  MousePointerClick,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  BrandPlayground,
  FaqList,
  WorkflowExplorer,
} from "@/components/landing/home-interactions";
import { HomepageSupport } from "@/components/landing/homepage-support";
import { SiteNav } from "@/components/site/site-nav";
import { SiteFooter } from "@/components/site/site-footer";
import { formatNumber, plans } from "@/lib/site/pricing";
import { company } from "@/lib/site/company";

const benchmark = [
  ["92", "sitemap URLs found"],
  ["88", "useful pages retained"],
  ["88k", "characters extracted"],
  ["58s", "crawl time"],
];

const included = [
  {
    icon: Globe2,
    title: "Website and sitemap training",
    text: "Sitemaps and same-site links, robots rules, duplicate and soft-404 detection, and product prices read straight from shop pages.",
  },
  {
    icon: BookOpenCheck,
    title: "Grounded answers",
    text: "Hybrid retrieval, source citations, pinned answers, and an evidence threshold that refuses unsupported questions.",
  },
  {
    icon: Inbox,
    title: "Conversation inbox",
    text: "Persistent visitor history, unread operator replies, tickets, attachments, feedback, and a clear path from automation to human review.",
  },
  {
    icon: MousePointerClick,
    title: "Agent actions",
    text: "Define JSON actions, collect leads, and connect the support experience to the workflows your team already owns.",
  },
];

const hostedPoints = [
  { icon: ShieldCheck, text: "Encrypted traffic behind Cloudflare" },
  { icon: Database, text: "Nightly backups kept off the server" },
  { icon: Globe2, text: "Widget locked to your own domains" },
  { icon: Users, text: "Each workspace kept separate" },
];

const faqs = [
  {
    question: "Do I need to install or host anything?",
    answer:
      "No. ChatGrain is fully hosted. You train your chatbot from the dashboard and add one line of code to your website; we run the servers, backups and updates.",
  },
  {
    question: "How much does it cost?",
    answer:
      "There is a free plan, and paid plans are $15, $39 and $99 a month, with 2 months free on yearly billing. Every new account gets all premium features free for its first 3 months, with no card needed.",
  },
  {
    question: "How does it avoid making up answers?",
    answer:
      "Every response begins with passages retrieved from your own content. Weak evidence produces an honest \"I don't know\" and a contact route instead of a guess, citations show the supporting page, and pinned answers override everything for critical questions.",
  },
  {
    question: "Can visitors talk to it?",
    answer:
      "Yes. Voice calls are built into the widget on every plan: visitors speak in English or Urdu and hear the answer, usually within about two seconds.",
  },
  {
    question: "Can the widget match my website?",
    answer:
      "The crawler detects your site name, icon, logo and main color. You can then change the agent name, welcome message, theme color, launcher and allowed domains before publishing.",
  },
  {
    question: "Is my data safe?",
    answer:
      "Traffic is encrypted, every workspace is kept separate, databases are backed up nightly off the server, and your content is used only to answer your visitors. It is never used to train AI models.",
  },
];

export default function Home() {
  return (
    <main className="home-page">
      <SiteNav />

      <section className="home-hero" id="top">
        <div className="home-shell home-hero-copy">
          <h1>
            Build a support agent from the knowledge you already own.
          </h1>
          <p>
            Point ChatGrain at your website. It reads the useful pages,
            remembers where every fact came from, and gives your customers
            a fast answer or an honest &ldquo;I don&apos;t know.&rdquo;
          </p>
          <form
            className="home-url-form"
            action="/dashboard/agents/new"
          >
            <Globe2 size={19} aria-hidden="true" />
            <input
              name="url"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              aria-label="Website URL"
              placeholder="yourwebsite.com"
            />
            <button type="submit">
              Train my site <ArrowRight size={16} />
            </button>
          </form>
          <div className="home-hero-actions">
            <Link href="/sign-up" className="home-primary-link">
              Start free, 3 months of every feature <ArrowRight size={16} />
            </Link>
            <Link href="/pricing" className="home-text-link">
              See pricing
            </Link>
          </div>
        </div>
      </section>

      <section className="home-benchmark" aria-label="Live crawler benchmark">
        <div className="home-shell home-benchmark-grid">
          <div className="home-benchmark-intro">
            <RefreshCw size={17} />
            <span>
              <b>Tested on a real JavaScript-rendered sitemap</b>
              <small>Local benchmark, 92 public URLs</small>
            </span>
          </div>
          {benchmark.map(([value, label]) => (
            <div className="home-benchmark-stat" key={label}>
              <strong>{value}</strong>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="home-section home-workflow" id="workflow">
        <div className="home-shell">
          <div className="home-section-heading home-heading-split">
            <h2>From a URL to a useful answer.</h2>
            <p>
              The training path is inspectable at every stage. You can see
              what was discovered, what was retained, and what supported each
              response.
            </p>
          </div>
          <WorkflowExplorer />
        </div>
      </section>

      <section className="home-section home-platform" id="platform">
        <div className="home-shell">
          <div className="home-section-heading">
            <h2>The work starts after the first answer.</h2>
            <p>
              Review conversations, improve weak responses, adapt the widget,
              and connect the agent to real support work.
            </p>
          </div>

          <div className="home-platform-grid">
            <article className="home-feature-card home-inbox-card">
              <div className="home-card-title">
                <Inbox size={19} />
                <span>
                  <b>Conversation inbox</b>
                  <small>Every answer stays reviewable</small>
                </span>
              </div>
              <div className="home-thread-list">
                {[
                  ["DW", "Duplicate subscription charge", "Resolved", "2m"],
                  ["TO", "API limits for our launch", "Open", "11m"],
                  ["LS", "Needs a billing specialist", "Handoff", "26m"],
                ].map(([initials, title, status, time], index) => (
                  <div className="home-thread" key={title}>
                    <span data-tone={index}>{initials}</span>
                    <div>
                      <b>{title}</b>
                      <small>{status}</small>
                    </div>
                    <time>{time}</time>
                  </div>
                ))}
              </div>
              <Link href="/docs/conversations-and-handoff">
                Review conversations <ArrowRight size={14} />
              </Link>
            </article>

            <article className="home-feature-card home-quality-card">
              <div className="home-card-title">
                <BarChart3 size={19} />
                <span>
                  <b>Answer quality</b>
                  <small>Evidence, not vanity metrics</small>
                </span>
              </div>
              <div className="home-quality-main">
                <strong>91%</strong>
                <span>grounded resolution</span>
              </div>
              <div className="home-chart" aria-hidden="true">
                {[36, 48, 43, 57, 55, 66, 64, 75, 81, 79, 88, 91].map(
                  (height, index) => (
                    <i key={index} style={{ height: `${height}%` }} />
                  ),
                )}
              </div>
              <div className="home-quality-foot">
                <span><i /> Answered with sources</span>
                <b>+12% this month</b>
              </div>
            </article>

            <BrandPlayground />

            <article className="home-feature-card home-action-card">
              <div className="home-card-title">
                <MousePointerClick size={19} />
                <span>
                  <b>Actions and handoff</b>
                  <small>Finish work or involve a person</small>
                </span>
              </div>
              <div className="home-action-flow">
                <span><MessageSquareText size={15} /> Customer asks</span>
                <i />
                <span><Bot size={15} /> Agent checks evidence</span>
                <i />
                <span><Users size={15} /> Human gets context</span>
              </div>
              <div className="home-handoff">
                <span className="home-handoff-icon">
                  <Users size={17} />
                </span>
                <div>
                  <b>Handoff requested</b>
                  <small>Transcript and matched sources attached</small>
                </div>
                <button type="button">Accept</button>
              </div>
            </article>
          </div>
        </div>
      </section>

      <section className="home-section home-human">
        <div className="home-shell home-human-grid">
          <div className="home-human-image">
            <Image
              src="/marketing/support-workflow.png"
              width={1536}
              height={1024}
              sizes="(max-width: 900px) 100vw, 56vw"
              alt="A support operator reviewing customer conversations connected to product documentation"
              priority={false}
            />
            <div className="home-image-caption">
              <ShieldCheck size={16} />
              Sources stay attached from document to answer
            </div>
          </div>
          <div className="home-human-copy">
            <h2>Automation should make support more human, not less.</h2>
            <p>
              ChatGrain handles the repeated questions and preserves the context
              for the ones that need judgment. Your team sees the source,
              conversation, feedback, and visitor details in one place.
            </p>
            <div className="home-human-list">
              <span>
                <BadgeCheck size={18} />
                <b>Verified replies</b>
                <small>Every factual answer can point back to evidence.</small>
              </span>
              <span>
                <Users size={18} />
                <b>Context-rich handoff</b>
                <small>People start where the agent stopped.</small>
              </span>
              <span>
                <RefreshCw size={18} />
                <b>Continuous improvement</b>
                <small>Feedback and pinned answers close knowledge gaps.</small>
              </span>
            </div>
          </div>
        </div>
      </section>

      <section className="home-section home-included" id="included">
        <div className="home-shell">
          <div className="home-section-heading home-heading-split">
            <h2>A working platform, not a landing-page promise.</h2>
            <p>
              These capabilities exist in the current application today. The
              roadmap is kept separate so “planned” never looks like
              “shipped.”
            </p>
          </div>
          <div className="home-included-grid">
            {included.map((item) => (
              <article key={item.title}>
                <item.icon size={21} />
                <h3>{item.title}</h3>
                <p>{item.text}</p>
                <span><Check size={13} /> Available now</span>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="home-section home-open" id="hosted">
        <div className="home-shell home-open-grid">
          <div className="home-open-copy">
            <h2>Nothing to install. We run it for you.</h2>
            <p>
              Train from the dashboard, paste one line into your website, and
              your support agent is live. Hosting, backups, security and
              updates are on us.
            </p>
            <div className="home-open-points">
              {hostedPoints.map(({ icon: Icon, text }) => (
                <span key={text}><Icon size={16} /> {text}</span>
              ))}
            </div>
            <Link className="home-light-button" href="/security">
              How we keep it secure <ArrowRight size={16} />
            </Link>
          </div>
          <div className="home-terminal" aria-label="Install snippet">
            <div className="home-terminal-bar">
              <span><i /><i /><i /></span>
              <b>your-website.html</b>
            </div>
            <pre><code>
              <span>&lt;!-- paste before &lt;/body&gt; --&gt;</span>{"\n"}
              &lt;script src=&quot;https://{company.domain}/embed.js&quot;{"\n"}
              {"  "}data-agent-id=&quot;your-agent-id&quot; async&gt;{"\n"}
              &lt;/script&gt;{"\n\n"}
              <em>live</em> chat widget on every page{"\n"}
              <em>live</em> voice calls ready{"\n"}
              <em>live</em> answers from your content
            </code></pre>
          </div>
        </div>
      </section>

      <section className="home-section home-plans" id="pricing">
        <div className="home-shell">
          <div className="home-section-heading home-heading-split">
            <h2>Simple pricing. 3 months free.</h2>
            <p>
              Start on any plan with every premium feature free for your first
              3 months, no card needed. Then pick a plan or stay on Free.
            </p>
          </div>
          <div className="home-plan-grid">
            {plans.map((plan) => (
              <article key={plan.id} className={`home-plan${plan.popular ? " is-popular" : ""}`}>
                {plan.popular ? <span className="pricing-badge">Most popular</span> : null}
                <h3>{plan.name}</h3>
                <div className="home-plan-price">
                  <strong>${plan.monthly}</strong><small>/ month</small>
                </div>
                <p>{plan.tagline}</p>
                <ul>
                  <li><Check size={14} /> {formatNumber(plan.replies)} AI replies / month</li>
                  <li><Check size={14} /> {plan.chatbots} chatbot{plan.chatbots > 1 ? "s" : ""}</li>
                  <li><Check size={14} /> Sync: {plan.autoSync.toLowerCase()}</li>
                </ul>
              </article>
            ))}
          </div>
          <Link href="/pricing" className="home-text-link home-plans-link">
            Compare plans and add-ons <ArrowRight size={15} />
          </Link>
        </div>
      </section>

      <section className="home-section home-faq" id="faq">
        <div className="home-shell home-faq-grid">
          <div className="home-faq-copy">
            <h2>Questions worth answering clearly.</h2>
            <p>
              No invented customer counts, fake testimonials, or feature
              badges for work that has not shipped.
            </p>
            <Link href="/docs/faq" className="home-text-link">
              More answers in the docs <ArrowRight size={15} />
            </Link>
          </div>
          <FaqList items={faqs} />
        </div>
      </section>

      <section className="home-final" id="roadmap">
        <div className="home-shell home-final-card">
          <div>
            <h2>Your documentation is already doing the hard part.</h2>
            <p>
              Give it a support interface your customers can actually use.
            </p>
          </div>
          <Link href="/sign-up" className="home-final-button">
            Start free <ArrowRight size={17} />
          </Link>
        </div>
      </section>

      <SiteFooter />
      <HomepageSupport agentId={process.env.DOCENT_SITE_AGENT_ID} />
    </main>
  );
}
