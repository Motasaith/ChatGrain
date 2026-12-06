import type { ContentPage } from "@/lib/site/content";
import { company } from "@/lib/site/company";
import { CONTENT_UNIT_CHARS, formatNumber, plans, TRIAL_MONTHS } from "@/lib/site/pricing";

const planRows = plans.map((p) => [
  p.name,
  formatNumber(p.replies),
  formatNumber(p.contentUnits),
  String(p.chatbots),
  String(p.members),
]);

const syncRows = plans.map((p) => [p.name, p.autoSync, p.manualSync, p.verification]);

/**
 * Customer documentation. Grouped in the sidebar by `docGroups`; each page is
 * written from what the product actually does today.
 */
export const docs: ContentPage[] = [
  {
    slug: "getting-started",
    title: "Getting started",
    description: "Create your account, train your first chatbot on your website and put it live in about ten minutes.",
    sections: [
      {
        id: "what-it-does",
        title: "What ChatGrain does",
        blocks: [
          { p: "ChatGrain turns your website and documents into an AI support agent. It reads your pages, remembers where every fact came from, and answers your visitors in a chat widget, by voice, or both. When the answer is not in your content it says so instead of guessing, and it can hand the conversation to your team." },
          { p: "ChatGrain is fully hosted: there is nothing to install on your server. You add one line of code to your website and manage everything from the dashboard." },
        ],
      },
      {
        id: "first-chatbot",
        title: "Create your first chatbot",
        blocks: [
          { steps: [
            "[Create an account](/sign-up). Every new account gets all premium features free for its first 3 months, no card needed.",
            "Open the dashboard and choose **New agent**. Give it a name your visitors will see, such as your shop's name.",
            "Enter your website address. ChatGrain finds your sitemap, reads the useful pages and skips account, cart and duplicate archive pages. See [Train on your website](/docs/train-on-your-website).",
            "Wait for training to finish. Small sites take a minute or two; the dashboard shows each page as it is read.",
            "Open the **Playground** and ask the questions your customers ask. Every answer shows the pages it came from.",
            "Copy the install snippet from **Deploy** and paste it into your website. See [Install the widget](/docs/install-the-widget).",
          ] },
          { note: "Ask the playground a question your content does not cover, too. A good support agent says \"I don't know\" and offers a contact route rather than making something up." },
        ],
      },
      {
        id: "next-steps",
        title: "Next steps",
        blocks: [
          { list: [
            "[Customize the widget](/docs/customize-the-widget) so it matches your brand.",
            "Add [pinned answers](/docs/pinned-answers) for questions that must be answered word for word.",
            "Set up [lead capture and human handoff](/docs/conversations-and-handoff) so no visitor gets stuck.",
            "Turn on [voice calls](/docs/voice-calls) if your customers prefer to talk.",
          ] },
        ],
      },
    ],
  },
  {
    slug: "train-on-your-website",
    title: "Train on your website",
    description: "How ChatGrain reads your website, which pages it keeps, and how to keep it up to date.",
    sections: [
      {
        id: "how-crawling-works",
        title: "How ChatGrain reads your site",
        blocks: [
          { p: "Training starts from the address you enter. ChatGrain reads your site's robots.txt and sitemap, then follows links on the same domain. Each page is cleaned before it is stored: navigation menus, headers, footers, cookie banners and cart widgets are removed so only the useful content remains." },
          { list: [
            "**Respects robots.txt.** Pages your site asks crawlers to skip are skipped.",
            "**Skips pages that are never knowledge.** Login, account, cart and checkout pages, tag and author archives, feeds and numbered pagination are left out.",
            "**Removes duplicates.** When two addresses show the same content, it is stored once.",
            "**Reads product data.** On shop pages, the product name, price, stock status and SKU are read from the page's structured data, so price questions are answered from the real price.",
          ] },
        ],
      },
      {
        id: "choose-pages",
        title: "Choose which pages are used",
        blocks: [
          { p: "Every page ChatGrain found is listed under the agent's **Sources**. You can exclude a single page that keeps giving wrong answers, or add include and exclude paths (for example, only `/help/` or everything except `/blog/`)." },
          { p: "Each page uses content units from your plan: one unit is up to 2,500 cleaned characters, so a typical page is one unit and a very long page uses several." },
        ],
      },
      {
        id: "keep-up-to-date",
        title: "Keep it up to date",
        blocks: [
          { p: "Automatic sync checks your site for new, changed and removed pages on your plan's schedule, and only re-reads pages whose content actually changed. You can also start a sync by hand. See [Billing and limits](/docs/billing-and-limits) for each plan's schedule." },
          { note: "If a crawl fails or stops early, the source shows why (for example, the site blocked the crawler or stopped responding). Retrying later, or excluding the slow section, usually fixes it." },
        ],
      },
    ],
  },
  {
    slug: "upload-files",
    title: "Upload files and text",
    description: "Train your chatbot on PDFs, spreadsheets, CSV files, text and HTML, alongside your website.",
    sections: [
      {
        id: "supported-files",
        title: "Supported files",
        blocks: [
          { table: { head: ["Type", "Extensions", "Good for"], rows: [
            ["PDF", ".pdf", "Manuals, brochures, policies"],
            ["Spreadsheets", ".xlsx, .xlsm, .xls", "Price lists, product catalogues"],
            ["CSV", ".csv", "Product exports, FAQs in rows"],
            ["Text", ".txt, .md, .json", "Notes, Markdown docs, structured data"],
            ["HTML", ".html", "Saved web pages"],
          ] } },
          { p: "Upload from the agent's **Sources** page. Files are processed in the background and appear in the source list when they are ready. The file content counts towards your content units in the same way as web pages." },
        ],
      },
      {
        id: "tips",
        title: "Tips for better answers",
        blocks: [
          { list: [
            "Prefer text-based PDFs. Scanned images of pages contain no text to read.",
            "In spreadsheets, give each column a clear header such as Product, Price, Size.",
            "Remove outdated files when you upload a new version, so old prices are not quoted.",
          ] },
        ],
      },
    ],
  },
  {
    slug: "pinned-answers",
    title: "Pinned answers",
    description: "Give exact answers to the questions that matter most, such as refunds, delivery times and opening hours.",
    sections: [
      {
        id: "what-they-are",
        title: "What pinned answers are",
        blocks: [
          { p: "A pinned answer is a question and the exact reply you want given. When a visitor asks the same thing, even in different words, the pinned answer is used instead of generating one. Use them for policies, prices and anything that must be worded precisely." },
          { p: "Pinned answers are matched by meaning, not only by identical words, and they do not use your AI reply allowance." },
        ],
      },
      {
        id: "fill-gaps",
        title: "Fill the gaps your visitors find",
        blocks: [
          { p: "The dashboard lists questions your chatbot could not answer from your content. Each one has a button to pin an answer, so the next visitor who asks gets a proper reply. Reviewing this list once a week is the quickest way to improve your chatbot." },
        ],
      },
    ],
  },
  {
    slug: "customize-the-widget",
    title: "Customize the widget",
    description: "Change your chatbot's name, colors, logo, welcome message, suggested questions and behavior.",
    sections: [
      {
        id: "appearance",
        title: "Appearance",
        blocks: [
          { p: "When ChatGrain trains on your site it detects your site name, logo, icon and main color and applies them. You can change any of them under the agent's **Appearance** settings: name, color, logo, launcher icon, position on the page, welcome message, teaser messages and suggested questions." },
          { p: "Answers can show the pages they came from (citations) and suggest follow-up questions; both can be turned off." },
        ],
      },
      {
        id: "behavior",
        title: "Behavior and instructions",
        blocks: [
          { p: "Under **Behavior** you write the agent's instructions: its tone, what it should focus on, and how to handle situations specific to your business. Strict mode makes the agent decline more readily when the evidence is weak, which suits regulated or high-stakes topics." },
          { p: "You can also set the message shown when no answer is found, and your business hours, so visitors outside them are told when your team is back." },
        ],
      },
      {
        id: "branding",
        title: "ChatGrain branding",
        blocks: [
          { p: "Free, Starter and Growth show a small \"Powered by ChatGrain\" link in the widget. Scale removes it, and it can be removed on Starter and Growth with an add-on. See [Pricing](/pricing)." },
        ],
      },
    ],
  },
  {
    slug: "install-the-widget",
    title: "Install the widget",
    description: "Add your chatbot to any website with one line of code, and restrict which domains can use it.",
    sections: [
      {
        id: "snippet",
        title: "Add the snippet",
        blocks: [
          { p: "Copy the snippet from your agent's **Deploy** tab and paste it before the closing `</body>` tag on every page where the chat should appear. It looks like this:" },
          { code: `<script src="https://${company.domain}/embed.js" data-agent-id="YOUR-AGENT-ID" async></script>` },
          { p: "The widget loads after your page, so it does not slow your site down." },
        ],
      },
      {
        id: "platforms",
        title: "Website builders",
        blocks: [
          { table: { head: ["Platform", "Where to paste it"], rows: [
            ["WordPress", "A header and footer plugin (footer section), or your theme's footer.php before </body>"],
            ["Shopify", "Online Store, Themes, Edit code, theme.liquid, before </body>"],
            ["Wix", "Settings, Custom code, add to Body - end, all pages"],
            ["Webflow", "Project settings, Custom code, Footer code"],
            ["Squarespace", "Settings, Advanced, Code injection, Footer"],
            ["Any HTML site", "Before </body> in your page template"],
          ] } },
        ],
      },
      {
        id: "allowed-domains",
        title: "Restrict where it runs",
        blocks: [
          { p: "Under **Deploy**, list the domains allowed to use your chatbot (for example `example.com`). Requests from other sites are refused, so nobody can copy your snippet onto their own site and use your reply allowance." },
          { note: "The widget works in private browsing windows and in browsers that block third-party cookies; visitors never need to sign in." },
        ],
      },
    ],
  },
  {
    slug: "conversations-and-handoff",
    title: "Conversations, leads and handoff",
    description: "Read every conversation, reply as a person, capture leads and hand visitors to your team.",
    sections: [
      {
        id: "inbox",
        title: "The conversation inbox",
        blocks: [
          { p: "Every conversation is saved with the visitor's questions, the answers, the sources used and any feedback. Open one to see exactly what the visitor saw. Your team can reply in the same conversation; the visitor sees the reply in their widget." },
        ],
      },
      {
        id: "handoff",
        title: "Hand off to a person",
        blocks: [
          { p: "When a visitor asks for a person, or the chatbot cannot answer twice in a row, it offers a contact form. The visitor's details and the full transcript arrive in your dashboard as a lead or ticket, so your team starts where the chatbot stopped." },
        ],
      },
      {
        id: "leads-and-tickets",
        title: "Leads and tickets",
        blocks: [
          { p: "Leads are visitors who left an email address or phone number. Tickets are requests that need your team. Both are listed in the dashboard with the conversation attached." },
        ],
      },
    ],
  },
  {
    slug: "actions",
    title: "Actions",
    description: "Let your chatbot collect leads, hand off, open links and call your own systems.",
    sections: [
      {
        id: "types",
        title: "Action types",
        blocks: [
          { table: { head: ["Action", "What it does"], rows: [
            ["Lead form", "Built in: collects a visitor's contact details and message"],
            ["Human handoff", "Built in: opens a ticket for your team with the transcript"],
            ["Link", "Sends the visitor a link, such as your booking or pricing page, when their request matches"],
            ["Webhook", "Sends a signed event to a URL you choose when a lead arrives, a visitor asks for a person, or a conversation is resolved"],
            ["Custom API", "Calls your own API to look something up, such as an order status, and answers from the result"],
          ] } },
          { p: "Create actions under **Actions** in the dashboard. For a link or a custom API, describe when it should be used; the chatbot uses it when a visitor's request matches. Each action has a test button." },
        ],
      },
      {
        id: "custom-api",
        title: "Custom API",
        blocks: [
          { p: "Choose GET or POST, a URL, and the parameters the chatbot should collect from the visitor. Put a parameter in the URL as `{name}`; the rest go in the query string (GET) or a JSON body (POST). If a required value is missing, the chatbot asks the visitor for it first." },
          { p: "Add headers such as `Authorization` for your API key. Header values are stored encrypted and never shown again. The API must be reachable on the public internet and answer within 8 seconds." },
          { p: "Visitors are not signed in, so treat every call as coming from a stranger. Only connect an API that is safe to answer for anyone: for an order lookup, require the order number together with the email used to order, and return only what the visitor needs, never addresses, payment details or other customers' data." },
        ],
      },
      {
        id: "webhooks",
        title: "Webhooks",
        blocks: [
          { p: "Each event is a POST with a JSON body: `event`, `createdAt`, `agent`, and `data` (the lead, ticket or conversation, with the recent transcript). The events are `lead.created`, `handoff.requested` and `conversation.resolved`." },
          { p: "Every request carries `X-ChatGrain-Event`, `X-ChatGrain-Delivery`, `X-ChatGrain-Timestamp` (Unix seconds) and `X-ChatGrain-Signature`. The signature is `sha256=` followed by the HMAC-SHA256, in hex, of the timestamp, a dot, and the raw body, keyed with the signing secret shown when you create the webhook. Check it and reject timestamps older than five minutes:" },
          { code: `const expected = "sha256=" + crypto.createHmac("sha256", SECRET).update(timestamp + "." + rawBody).digest("hex");` },
          { p: "Answer with any 2xx status within 10 seconds. Failed deliveries are retried after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours. **Recent deliveries** on the action shows what happened." },
        ],
      },
    ],
  },
  {
    slug: "voice-calls",
    title: "Voice calls",
    description: "Let visitors talk to your chatbot out loud from the widget, with answers spoken back.",
    sections: [
      {
        id: "how-it-works",
        title: "How voice calls work",
        blocks: [
          { p: "Visitors tap the call button in the widget and speak. ChatGrain transcribes the question, finds the answer in your content and speaks it back, usually within about two seconds. The written transcript appears on screen, with links to the pages used." },
          { list: [
            "Visitors can speak English or Urdu; the language is detected automatically.",
            "Spoken answers are kept short, one or two sentences, with an offer to say more.",
            "A visitor can interrupt by talking over the answer.",
            "Background noise and other people talking nearby are filtered out where possible; a headset gives the best results in a noisy place.",
          ] },
          { p: "Voice calls are included on every plan and use your AI reply allowance like written answers." },
        ],
      },
      {
        id: "requirements",
        title: "Requirements",
        blocks: [
          { p: "Voice calls work in current versions of Chrome, Edge, Safari and Firefox on desktop and mobile. The visitor's browser asks for microphone permission the first time." },
        ],
      },
    ],
  },
  {
    slug: "analytics",
    title: "Analytics",
    description: "See how many questions your chatbot answers, what visitors ask and where your content has gaps.",
    sections: [
      {
        id: "what-you-see",
        title: "What the dashboard shows",
        blocks: [
          { list: [
            "Conversations and messages over time.",
            "How many answers were grounded in your content and how many were declined.",
            "The questions your chatbot could not answer, ready to turn into pinned answers.",
            "Visitor feedback on individual answers.",
          ] },
          { p: "Your AI reply and content unit usage for the month is shown alongside, so you can see how close you are to your plan's limits." },
        ],
      },
    ],
  },
  {
    slug: "team-and-workspace",
    title: "Team and workspace",
    description: "What a workspace holds, and where team access stands today.",
    sections: [
      {
        id: "members",
        title: "Team members",
        blocks: [
          { p: "A workspace holds your chatbots, their content and conversations. You can rename it from **Settings**, and every change is recorded in the workspace's activity log." },
          { note: "Team invitations are coming soon. Today each workspace is used by one account. The member numbers listed for each plan take effect when invitations launch; until then, contact support if you need a colleague to have access." },
        ],
      },
    ],
  },
  {
    slug: "billing-and-limits",
    title: "Billing and limits",
    description: "How your plan is measured, what happens when you reach a limit, and how plan changes work.",
    sections: [
      {
        id: "trial",
        title: `${TRIAL_MONTHS}-month free trial`,
        blocks: [
          { p: `Every new account gets all premium features free for its first ${TRIAL_MONTHS} months, with no card needed. The trial starts the day your account is created and gives the Scale plan's features and limits. Afterwards you choose a paid plan or continue on Free; nothing is deleted. There is one trial per person.` },
        ],
      },
      {
        id: "measured",
        title: "What is measured",
        blocks: [
          { table: { head: ["Plan", "AI replies / month", "Content units", "Chatbots", "Team members (coming soon)"], rows: planRows } },
          { h3: "AI replies" },
          { p: "An AI reply is one successful answer generated by the AI and delivered to a visitor. Messages from your own team are not counted, a reply that fails does not use any allowance, and answers that come straight from a pinned answer or a greeting are not AI replies. The allowance is shared by every chatbot in your workspace and resets at the start of each calendar month (UTC)." },
          { h3: "Content units" },
          { p: `Indexed content is measured in units of up to ${formatNumber(CONTENT_UNIT_CHARS)} cleaned characters. A typical page is one unit; a very long page uses several. When a plan has fewer units left than a website has pages, ChatGrain indexes the pages that fit and stops.` },
        ],
      },
      {
        id: "limits",
        title: "When you reach a limit",
        blocks: [
          { list: [
            "At 80% of a monthly allowance, the dashboard shows a warning.",
            "At 100% of AI replies, the chatbot stops generating answers and offers visitors a contact form, so they can still reach you.",
            "Over a content, chatbot or team limit, what you already have keeps working. Only new additions are blocked until you upgrade or remove something.",
            "Nothing is ever charged automatically for going over.",
          ] },
        ],
      },
      {
        id: "sync",
        title: "Synchronization",
        blocks: [
          { table: { head: ["Plan", "Automatic sync", "Manual sync", "Known-page verification"], rows: syncRows } },
          { p: "Automatic sync checks your website for new, updated and removed content on your plan's schedule and re-indexes only what changed. Manual sync requests use the same queue and limits." },
        ],
      },
      {
        id: "changes",
        title: "Upgrades, downgrades and yearly billing",
        blocks: [
          { p: "Yearly billing gives you 2 months free: Starter $150 a year, Growth $390 and Scale $990. Moving to a smaller plan never deletes anything; if you are over the smaller plan's limits, existing content keeps working and only new additions are blocked. Nothing is charged during the free trial. See the [refund policy](/refund-policy)." },
        ],
      },
    ],
  },
  {
    slug: "security-and-privacy",
    title: "Security and privacy",
    description: "How ChatGrain protects your content and your visitors' conversations.",
    sections: [
      {
        id: "summary",
        title: "In short",
        blocks: [
          { list: [
            "All traffic is encrypted in transit (HTTPS), and the service sits behind Cloudflare's network.",
            "Each workspace's chatbots, content and conversations are kept separate from every other customer's.",
            "Databases are backed up nightly, with copies kept off the server.",
            "The widget can be limited to your own domains, and public requests are rate-limited.",
            "Your content is used to answer your visitors only. It is never used to train AI models.",
          ] },
          { p: "Read the full [security overview](/security) and [privacy policy](/privacy)." },
        ],
      },
    ],
  },
  {
    slug: "faq",
    title: "Frequently asked questions",
    description: "Quick answers about accuracy, languages, data and setup.",
    sections: [
      {
        id: "accuracy",
        title: "Accuracy",
        blocks: [
          { h3: "Can the chatbot make things up?" },
          { p: "ChatGrain answers from passages it found in your content and shows the pages it used. When the evidence is weak it says it does not know and offers a contact route instead of guessing. Pinned answers let you fix any answer exactly." },
          { h3: "Why did it not answer a question my website covers?" },
          { p: "Usually because the page was excluded, not yet synced, or the information is in an image rather than text. Check the page under **Sources**, sync again, or add a pinned answer." },
        ],
      },
      {
        id: "languages",
        title: "Languages",
        blocks: [
          { h3: "Which languages does it speak?" },
          { p: "Written chat answers in the language the visitor writes in, including Urdu. Voice calls understand English and Urdu and speak answers in English." },
        ],
      },
      {
        id: "setup",
        title: "Setup",
        blocks: [
          { h3: "Do I need a developer?" },
          { p: "No. Training needs only your website address, and installing is one line of code pasted into your site. If you would rather we do it, assisted setup is available as an add-on." },
          { h3: "Do I need to host anything?" },
          { p: "No. ChatGrain is fully hosted; there is nothing to install or maintain." },
        ],
      },
    ],
  },
];

export const docGroups: Array<[string, string[]]> = [
  ["Start here", ["getting-started", "faq"]],
  ["Train your agent", ["train-on-your-website", "upload-files", "pinned-answers"]],
  ["Put it live", ["customize-the-widget", "install-the-widget", "voice-calls"]],
  ["Work with visitors", ["conversations-and-handoff", "actions", "analytics"]],
  ["Account", ["team-and-workspace", "billing-and-limits", "security-and-privacy"]],
];

export function docBySlug(slug: string) {
  return docs.find((doc) => doc.slug === slug);
}
