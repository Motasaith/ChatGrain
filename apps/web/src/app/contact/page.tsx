import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, LifeBuoy, Mail, MessageCircle } from "lucide-react";
import { SitePage } from "@/components/site/site-page";
import { company } from "@/lib/site/company";

export const metadata: Metadata = {
  title: "Contact",
  description: `Get in touch with the ${company.product} team for sales, support, billing or privacy questions.`,
  alternates: { canonical: "/contact" },
};

export default function ContactPage() {
  const cards = [
    { icon: MessageCircle, title: "Ask our assistant", text: "The chat button in the corner answers questions about ChatGrain instantly, and can pass you to the team.", action: null },
    { icon: Mail, title: "Sales and general", text: "Plans, demos, partnerships and assisted setup.", action: [company.supportEmail, `mailto:${company.supportEmail}`] },
    { icon: LifeBuoy, title: "Customer support", text: "Help with your account or chatbot. Paid plans get email support; Scale gets priority.", action: [company.supportEmail, `mailto:${company.supportEmail}`] },
    { icon: BookOpen, title: "Documentation", text: "Step-by-step guides for training, installing and running your chatbot.", action: ["Read the docs", "/docs"] },
  ] as const;

  return (
    <SitePage
      eyebrow="Contact"
      title="We would like to hear from you."
      intro="Pick the quickest route for your question."
      wide
    >
      <section className="home-shell site-section">
        <div className="contact-grid">
          {cards.map(({ icon: Icon, title, text, action }) => (
            <article key={title} className="feature-card">
              <span className="feature-icon"><Icon size={19} aria-hidden /></span>
              <h2>{title}</h2>
              <p>{text}</p>
              {action ? (
                action[1].startsWith("/") ? <Link href={action[1]}>{action[0]}</Link> : <a href={action[1]}>{action[0]}</a>
              ) : null}
            </article>
          ))}
        </div>
        <p className="site-small">
          Privacy requests: <a href={`mailto:${company.privacyEmail}`}>{company.privacyEmail}</a>. See the <Link href="/privacy">privacy policy</Link>.
        </p>
      </section>
    </SitePage>
  );
}
