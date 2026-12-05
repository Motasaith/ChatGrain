import type { ContentPage } from "@/lib/site/content";
import { company } from "@/lib/site/company";

const contact = `[${company.supportEmail}](mailto:${company.supportEmail})`;
const privacyContact = `[${company.privacyEmail}](mailto:${company.privacyEmail})`;

export const legalPages: ContentPage[] = [
  {
    slug: "privacy",
    title: "Privacy policy",
    description: `How ${company.product} collects, uses and protects personal information about our customers and the visitors who talk to their chatbots.`,
    sections: [
      {
        id: "who-we-are",
        title: "Who we are",
        blocks: [
          { p: `${company.product} (${company.domain}) is operated by ${company.legalName} ("we", "us"). We provide a hosted service that lets businesses ("customers") build AI support agents trained on their own content and add them to their websites. This policy explains what personal information we handle, why, and your choices. Questions go to ${privacyContact}.` },
          { p: "We act in two roles. For our customers' account information we decide how it is used (we are the controller). For the conversations visitors have with a customer's chatbot, and the content a customer uploads, we process the information on the customer's behalf and under their instructions (we are a processor); the customer's own privacy policy also applies to those visitors." },
        ],
      },
      {
        id: "what-we-collect",
        title: "What we collect",
        blocks: [
          { h3: "From customers" },
          { list: [
            "Account details: name, email address and sign-in information, handled by our authentication provider.",
            "Workspace content: website addresses, uploaded files, pinned answers, agent settings and instructions.",
            "Billing details when paid plans are purchased: plan, invoices and payment status. Card details are handled by the payment provider and never stored by us.",
            "Usage data: sign-in times, actions taken in the dashboard (kept in an activity log), and usage counts such as AI replies and indexed content.",
          ] },
          { h3: "From visitors to a customer's chatbot" },
          { list: [
            "Messages typed or spoken in the widget, the chatbot's answers and any feedback given.",
            "For voice calls, the audio of each question is sent for transcription and is not stored; the text transcript is kept with the conversation.",
            "Images or files a visitor chooses to attach.",
            "Contact details a visitor chooses to leave, such as an email address or phone number in a lead form.",
            "Technical data: a random visitor identifier stored in the browser, the page the chat was opened on, approximate country, browser type and IP address (used for security and rate limiting).",
          ] },
        ],
      },
      {
        id: "how-we-use",
        title: "How we use it",
        blocks: [
          { list: [
            "To provide the service: train chatbots, answer visitors, show conversations to the customer, and send the notifications the customer asks for.",
            "To keep the service secure and reliable: preventing abuse, rate limiting, diagnosing errors and backing up data.",
            "To bill for paid plans and to contact customers about their account.",
            "To improve the product, using aggregated usage information.",
          ] },
          { p: "**We do not sell personal information, and we do not use customers' content or visitors' conversations to train AI models.** The AI providers we use process content only to produce the answer requested." },
        ],
      },
      {
        id: "processors",
        title: "Service providers we use",
        blocks: [
          { p: "We use a small number of providers to run the service. Each receives only what it needs for its task." },
          { table: { head: ["Provider", "Purpose"], rows: [
            ["Hostinger", "Server hosting for the application and its database"],
            ["Cloudflare", "Network protection and delivery, file storage, and creating the search index of customers' content"],
            ["Clerk", "Customer sign-in and account security"],
            ["Ollama Cloud", "Generating chatbot answers from the customer's content"],
            ["Groq", "Transcribing visitors' spoken questions in voice calls"],
            ["Sentry", "Error reports so we can fix faults"],
            ["Resend / email provider", "Sending account and notification emails"],
          ] } },
          { p: "Some providers are located outside your country, including in the United States. Where required, we rely on appropriate safeguards for those transfers." },
        ],
      },
      {
        id: "retention",
        title: "How long we keep it",
        blocks: [
          { list: [
            "Workspace content and conversations are kept while the customer's account is active, and deleted when the customer deletes them or closes the account.",
            "Backups are kept for up to 30 days and then overwritten.",
            "Security and activity logs are kept for a limited period and then deleted automatically.",
            "Billing records are kept for as long as tax and accounting law requires.",
          ] },
        ],
      },
      {
        id: "your-rights",
        title: "Your rights and choices",
        blocks: [
          { p: `Depending on where you live, you may have the right to access, correct, delete or receive a copy of your personal information, and to object to or restrict some processing. Customers can change most account information in the dashboard. To make a request, email ${privacyContact}. Visitors who talked to a customer's chatbot should contact that business first, since it decides how its conversations are used; we will help it respond.` },
        ],
      },
      {
        id: "security",
        title: "Security",
        blocks: [
          { p: "We protect information with encryption in transit, separation between customers' workspaces, restricted server access, and nightly backups kept off the server. No system is perfectly secure; if a breach affects your information we will tell you as the law requires. See our [security overview](/security)." },
        ],
      },
      {
        id: "children",
        title: "Children",
        blocks: [
          { p: "The service is not directed at children under 13, and customers may not use it to collect information from them." },
        ],
      },
      {
        id: "changes",
        title: "Changes to this policy",
        blocks: [
          { p: `We may update this policy as the service changes. The date at the top shows the latest version, and we will tell customers about significant changes by email or in the dashboard. Last updated ${company.legalUpdated}.` },
        ],
      },
    ],
  },
  {
    slug: "terms",
    title: "Terms of service",
    description: `The agreement between you and ${company.legalName} for using ${company.product}.`,
    sections: [
      {
        id: "agreement",
        title: "The agreement",
        blocks: [
          { p: `These terms govern your use of ${company.product} (the "service"), operated by ${company.legalName}. By creating an account or using the service you agree to them on behalf of yourself or the organization you represent. If you do not agree, do not use the service.` },
        ],
      },
      {
        id: "accounts",
        title: "Accounts",
        blocks: [
          { list: [
            "You must give accurate information and keep your sign-in details secure. You are responsible for activity in your account.",
            "You must be at least 18 and able to enter a binding agreement.",
            "One free trial per person or organization.",
          ] },
        ],
      },
      {
        id: "your-content",
        title: "Your content",
        blocks: [
          { p: "You keep all rights in the content you provide (websites, files, instructions) and in your visitors' conversations. You give us permission to store, process and use it only to provide the service to you. You confirm you have the right to use the content you add, and that publishing a chatbot trained on it does not break any law or anyone's rights." },
          { p: "You are responsible for telling your visitors that they are talking to an AI assistant and for your own privacy notice to them." },
        ],
      },
      {
        id: "ai-answers",
        title: "AI-generated answers",
        blocks: [
          { p: "Answers are generated automatically from your content and can be incomplete or wrong. The service is designed to decline when evidence is weak and to show its sources, but you are responsible for reviewing your chatbot's behavior and for any decisions made from its answers. Do not rely on it for medical, legal, financial or safety-critical advice." },
        ],
      },
      {
        id: "plans-payment",
        title: "Plans, payment and cancellation",
        blocks: [
          { list: [
            "Plans, prices and allowances are listed on the [pricing page](/pricing) and in [Billing and limits](/docs/billing-and-limits).",
            "Paid plans renew automatically each month or year until cancelled. You can cancel at any time; the plan stays active until the end of the period you paid for.",
            "We may change prices with at least 30 days' notice; changes apply from your next renewal.",
            "Refunds are covered by the [refund policy](/refund-policy).",
          ] },
        ],
      },
      {
        id: "acceptable-use",
        title: "Acceptable use",
        blocks: [
          { p: "You must follow the [acceptable use policy](/acceptable-use). We may suspend a chatbot or account that breaks it, puts the service or others at risk, or is used unlawfully, and will tell you why when we can." },
        ],
      },
      {
        id: "availability",
        title: "Availability and changes",
        blocks: [
          { p: "We work to keep the service available and to fix problems quickly, but it is provided \"as is\" without a guarantee of uninterrupted operation. We may improve or change features; we will give notice before removing a feature you pay for." },
        ],
      },
      {
        id: "liability",
        title: "Liability",
        blocks: [
          { p: "To the extent the law allows, we are not liable for indirect or consequential losses, lost profits or lost data, and our total liability for any claim is limited to the amount you paid us in the 12 months before the claim. Nothing in these terms limits liability that cannot be limited by law." },
        ],
      },
      {
        id: "ending",
        title: "Ending the agreement",
        blocks: [
          { p: "You can close your account at any time from the dashboard or by contacting us. We may end the agreement if you seriously breach these terms. After closing, your content is deleted as described in the [privacy policy](/privacy)." },
        ],
      },
      {
        id: "law",
        title: "Governing law and contact",
        blocks: [
          { p: `These terms are governed by the laws of ${company.country}. Questions about them go to ${contact}. Last updated ${company.legalUpdated}.` },
        ],
      },
    ],
  },
  {
    slug: "cookies",
    title: "Cookie policy",
    description: `The cookies and browser storage ${company.product} uses on its website, dashboard and chat widget.`,
    sections: [
      {
        id: "summary",
        title: "In short",
        blocks: [
          { p: "We use only what is needed to run the service: to keep you signed in, to protect the site from abuse, and to remember your chat. **We do not use advertising or tracking cookies.**" },
        ],
      },
      {
        id: "what-we-use",
        title: "What we use",
        blocks: [
          { table: { head: ["Name", "Where", "Purpose", "Type"], rows: [
            ["Clerk session cookies (__session, __client_uat and similar)", "Dashboard and sign-in", "Keep you signed in securely", "Necessary"],
            ["Cloudflare cookies (__cf_bm, cf_clearance)", "All pages", "Tell people from bots and block attacks", "Necessary"],
            ["Chat session (browser local storage)", "Chat widget", "A random visitor ID and the current conversation, so a chat survives a page reload", "Necessary"],
            ["Widget preferences (browser local storage)", "Chat widget", "Remember that you closed a prompt so it is not shown again", "Functional"],
            ["chatgrain_impersonation", "Dashboard, staff only", "Used only when our support staff access an account at the customer's request", "Necessary"],
          ] } },
        ],
      },
      {
        id: "control",
        title: "Your choices",
        blocks: [
          { p: "You can clear or block cookies and site storage in your browser settings. Blocking necessary cookies stops sign-in from working; clearing the chat storage starts a new conversation. Questions go to " + privacyContact + `. Last updated ${company.legalUpdated}.` },
        ],
      },
    ],
  },
  {
    slug: "acceptable-use",
    title: "Acceptable use policy",
    description: `What you may and may not do with ${company.product} and the chatbots you build with it.`,
    sections: [
      {
        id: "not-allowed",
        title: "Not allowed",
        blocks: [
          { list: [
            "Breaking any law, or helping others to, including consumer protection, privacy and intellectual property law.",
            "Training a chatbot on content you do not have the right to use.",
            "Pretending to be a person or organization you are not, or hiding that visitors are talking to an AI where the law requires you to say so.",
            "Collecting sensitive personal information (such as health or payment card data) through the chat without proper safeguards.",
            "Spam, phishing, malware, harassment, hate speech or content that sexualizes minors.",
            "Attempting to break, overload, probe or reverse engineer the service, or to get around plan limits.",
            "Reselling the service without our written agreement.",
          ] },
        ],
      },
      {
        id: "enforcement",
        title: "What happens if it is broken",
        blocks: [
          { p: `We may remove content, pause a chatbot or suspend an account that breaks this policy, and will tell you why when we can. To report misuse, email ${contact}. Last updated ${company.legalUpdated}.` },
        ],
      },
    ],
  },
  {
    slug: "refund-policy",
    title: "Refund policy",
    description: `How refunds and cancellations work for ${company.product} paid plans.`,
    sections: [
      {
        id: "trial-first",
        title: "Try before you pay",
        blocks: [
          { p: "Every new account gets all premium features free for its first 3 months, with no card needed, so you can be sure the service suits you before paying anything." },
        ],
      },
      {
        id: "refunds",
        title: "Refunds",
        blocks: [
          { list: [
            "**Monthly plans:** if you are not satisfied, ask within 7 days of your first paid charge and we will refund it in full. Later monthly charges are not refunded, but you can cancel at any time.",
            "**Yearly plans:** ask within 14 days of the charge for a full refund. After that, yearly plans are not refunded, but you keep access until the end of the year.",
            "**Add-ons** follow the same rules as the plan they are bought with. One-off assisted setup is refunded only if the work has not started.",
            "Refunds go back to the original payment method.",
          ] },
        ],
      },
      {
        id: "cancel",
        title: "Cancelling",
        blocks: [
          { p: `Cancel from the dashboard or by emailing ${contact}. Your plan stays active until the end of the period you paid for, then the account moves to Free; nothing is deleted. Last updated ${company.legalUpdated}.` },
        ],
      },
    ],
  },
];

export function legalBySlug(slug: string) {
  return legalPages.find((page) => page.slug === slug);
}
