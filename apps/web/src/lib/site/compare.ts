/**
 * Competitor facts for the comparison pages, copied from each product's own
 * pricing page on the date below. Prices change: re-check before relying on
 * them, and update `checkedOn` when you do.
 */
export const checkedOn = "5 December 2026";

export type Competitor = {
  slug: string;
  name: string;
  url: string;
  entryPrice: string;
  freeOption: string;
  allowance: string;
  branding: string;
  autoSync: string;
  channels: string;
  strengths: string[];
  chatgrainEdge: string[];
};

export const competitors: Competitor[] = [
  {
    slug: "chatbase",
    name: "Chatbase",
    url: "https://www.chatbase.co/pricing",
    entryPrice: "Hobby $32/mo billed yearly (Basic $120, Business $400 yearly)",
    freeOption: "7-day trial on paid plans; no free plan stated",
    allowance: "Hobby: 700 message credits, 1 agent, 40 MB training content, 2 members",
    branding: "Branding removal is a $99/mo add-on on every plan",
    autoSync: "Auto-resync on Basic and above, not on Hobby",
    channels: "Slack, WhatsApp, Messenger, Instagram, Shopify, Calendly, WordPress on all plans; API, Zapier, HubSpot, Zendesk and voice on Basic and above",
    strengths: [
      "Very wide range of channels and integrations, including WhatsApp, Instagram and CRMs",
      "AI actions and procedures for complex workflows",
      "Unlimited team members from the Basic plan",
    ],
    chatgrainEdge: [
      "Starter is $15/mo with 1,000 AI replies, against Chatbase's $32/mo (yearly) for 700 credits",
      "3 months of every premium feature free with no card, against a 7-day trial",
      "Branding removal included in Scale, or $35/mo, against $99/mo",
      "Automatic website sync from Starter",
      "Voice calls in the widget on every plan",
    ],
  },
  {
    slug: "sitegpt",
    name: "SiteGPT",
    url: "https://sitegpt.ai/pricing",
    entryPrice: "Starter $59/mo, or $39/mo billed yearly",
    freeOption: "No free plan; 7-day trial with a card required",
    allowance: "Starter: up to 4,000 messages, 1 chatbot, 1,000 pages, 1 team member",
    branding: "Branding removal is a $39/mo add-on",
    autoSync: "Manual refresh on Starter; monthly from Growth, weekly on Scale",
    channels: "Slack, Messenger, Google Chat, Crisp, Zoho and more from Growth; WhatsApp and AI email as paid add-ons",
    strengths: [
      "High message allowances on its default model",
      "Help-desk integrations such as Crisp, Freshdesk and Zendesk",
      "Same 2,500-character page unit as ChatGrain, so content limits compare directly",
    ],
    chatgrainEdge: [
      "Starter is $15/mo against $59/mo (or $39 yearly)",
      "A free plan, and a 3-month trial with no card",
      "Automatic sync from Starter instead of manual refresh only",
      "Voice calls included",
    ],
  },
  {
    slug: "docsbot",
    name: "DocsBot AI",
    url: "https://docsbot.ai/pricing",
    entryPrice: "Personal $49/mo (Standard $149, Business $499)",
    freeOption: "Free plan: 1 bot, 50 source pages, 100 AI credits/mo; bot may expire after 30 days",
    allowance: "Personal: 5,000 AI credits, 1 bot, 5,000 source pages, 1 user",
    branding: "Unbranded widget only on Business ($499/mo)",
    autoSync: "Monthly source refresh on Personal, weekly on Standard and Business",
    channels: "Slack, Messenger, WhatsApp, Telegram, Zapier, Calendly from Personal; Help Scout, CRM delivery, MCP from Standard",
    strengths: [
      "Large source-page allowances",
      "Many documentation-oriented integrations and ticket imports",
      "14-day money-back guarantee",
    ],
    chatgrainEdge: [
      "Paid plans start at $15/mo against $49/mo",
      "Remove branding from $35/mo or in Scale ($99), against the $499 Business plan",
      "Free plan does not expire",
      "Voice calls included",
    ],
  },
  {
    slug: "chatling",
    name: "Chatling",
    url: "https://chatling.ai/pricing",
    entryPrice: "Starter $25/mo or $250/yr (Growth $75, Scale $295)",
    freeOption: "Free plan: 200 AI credits/mo, 1 agent, website only",
    allowance: "Starter: 1,750 AI credits, 2 agents, 10M knowledge-base characters, 2 seats",
    branding: "Branding removal $35/mo add-on on Starter and Growth; included in Scale",
    autoSync: "Weekly or monthly on Starter; daily, weekly or monthly from Growth",
    channels: "WhatsApp, Instagram, Messenger, Telegram, Slack, Zapier, API from Starter; Zendesk, HubSpot from Growth",
    strengths: [
      "Visual workflow builder and live chat",
      "Messaging channels from its entry plan",
      "Generous knowledge-base size",
    ],
    chatgrainEdge: [
      "Starter is $15/mo against $25/mo",
      "3 months of every premium feature free",
      "Voice answers spoken back in the widget",
    ],
  },
  {
    slug: "customgpt",
    name: "CustomGPT.ai",
    url: "https://customgpt.ai/pricing/",
    entryPrice: "Standard $99/mo, or $89/mo billed yearly (Premium $499)",
    freeOption: "No free plan; 7-day trial with a card required",
    allowance: "Standard: 1,000 queries, 10 agents, 5,000 documents per agent, 3 members",
    branding: "Branding removal on Premium ($499/mo) and above",
    autoSync: "Website auto-sync on Premium",
    channels: "Slack, Zapier, WordPress, Wix, Google Drive, Notion, Confluence from Standard; SharePoint, HubSpot from Premium",
    strengths: [
      "Many document connectors (Drive, Notion, Confluence, SharePoint)",
      "Developer API",
      "Enterprise options such as SSO",
    ],
    chatgrainEdge: [
      "Comparable reply volume (1,000) from $15/mo against $99/mo",
      "Automatic website sync from Starter instead of Premium only",
      "A free plan and a 3-month trial with no card",
    ],
  },
  {
    slug: "wonderchat",
    name: "Wonderchat",
    url: "https://wonderchat.io/pricing",
    entryPrice: "Starter $32.50/mo billed yearly (Basic $125, Scale $417 yearly)",
    freeOption: "Free plan: 50 AI replies/mo, 1 agent, 100 web pages",
    allowance: "Starter: 500 AI replies, 1 agent, 200 web pages per agent, unlimited seats",
    branding: "Badge removed on Enterprise only",
    autoSync: "Monthly webpage retraining on Starter and Basic, weekly on Scale",
    channels: "Email, Messenger, Instagram, Telegram on all plans; Slack, WhatsApp from Starter; Teams, voice, API from Basic",
    strengths: [
      "Unlimited team seats on paid plans",
      "Many messaging channels",
      "Help-desk ticket integrations on higher plans",
    ],
    chatgrainEdge: [
      "Starter is $15/mo with 1,000 AI replies against $32.50/mo (yearly) for 500",
      "Branding removal available from $35/mo instead of Enterprise only",
      "Voice calls on every plan",
    ],
  },
];

export function competitorBySlug(slug: string) {
  return competitors.find((competitor) => competitor.slug === slug);
}

/** Where ChatGrain is honestly behind today, shown on every comparison page. */
export const chatgrainGaps = [
  "Messaging channels such as WhatsApp, Instagram and Slack are not available yet; ChatGrain works through its website widget and voice calls.",
  "No CRM or help-desk integrations (HubSpot, Zendesk) yet; webhooks and custom API actions can connect your own systems.",
  "Document connectors such as Google Drive and Notion are not available yet; upload files or train on your website instead.",
  "Team invitations are not available yet; each workspace is used by one account for now.",
];
