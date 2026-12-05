import type { Metadata } from "next";
import { SitePage } from "@/components/site/site-page";
import { Prose, Toc } from "@/components/site/prose";
import { company } from "@/lib/site/company";
import type { Section } from "@/lib/site/content";

export const metadata: Metadata = {
  title: "Security",
  description: `How ${company.product} protects your content and your visitors' conversations: encryption, isolation, backups, access control and abuse protection.`,
  alternates: { canonical: "/security" },
};

const sections: Section[] = [
  {
    id: "infrastructure",
    title: "Infrastructure",
    blocks: [
      { list: [
        "All traffic is encrypted in transit with HTTPS, and the service is reached only through Cloudflare's network, which absorbs attacks before they reach our servers.",
        "Servers accept application traffic only from Cloudflare; everything else is blocked by a firewall.",
        "Each part of the service runs as its own restricted system user, so one component cannot read another's data.",
        "Databases are backed up every night, with copies kept on separate storage away from the server.",
      ] },
    ],
  },
  {
    id: "isolation",
    title: "Your data, kept separate",
    blocks: [
      { list: [
        "Every workspace's chatbots, content and conversations are separated from every other customer's.",
        "Your content is used only to answer your visitors. It is never used to train AI models.",
        "The AI providers we use receive only the passages needed for each answer.",
      ] },
    ],
  },
  {
    id: "widget",
    title: "Widget protection",
    blocks: [
      { list: [
        "Restrict your chatbot to your own domains so nobody else can use it.",
        "Public requests are rate-limited per visitor to stop abuse of your allowance.",
        "Website addresses submitted for training are checked so the crawler cannot be pointed at private networks.",
      ] },
    ],
  },
  {
    id: "access",
    title: "Access control",
    blocks: [
      { list: [
        "Sign-in is handled by a dedicated authentication provider.",
        "Team members each sign in with their own account, and changes are recorded in the workspace's activity log.",
        "Our staff access a customer's workspace only to help with a support request, and that access is logged.",
        "Server access is limited to key-based logins for named administrators.",
      ] },
    ],
  },
  {
    id: "report",
    title: "Report a security issue",
    blocks: [
      { p: `If you believe you have found a vulnerability, email [${company.supportEmail}](mailto:${company.supportEmail}) with the details. Please give us a reasonable time to fix it before disclosing it publicly. See also the [privacy policy](/privacy).` },
    ],
  },
];

export default function SecurityPage() {
  return (
    <SitePage
      eyebrow="Security"
      title="Security you do not have to manage."
      intro="ChatGrain is fully hosted, so protecting the service is our job. Here is how we do it."
      wide
    >
      <div className="home-shell legal-shell">
        <article className="docs-article-body"><Prose sections={sections} /></article>
        <Toc sections={sections} />
      </div>
    </SitePage>
  );
}
