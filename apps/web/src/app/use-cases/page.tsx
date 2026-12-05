import type { Metadata } from "next";
import { Check, GraduationCap, HeartPulse, Laptop, ShoppingBag, Building2, Wrench } from "lucide-react";
import { PrimaryButton, SitePage } from "@/components/site/site-page";

export const metadata: Metadata = {
  title: "Use cases",
  description:
    "How online shops, service businesses, software companies, schools and agencies use ChatGrain to answer customers around the clock.",
  alternates: { canonical: "/use-cases" },
};

const cases = [
  {
    icon: ShoppingBag,
    title: "Online shops",
    text: "Answer price, stock, delivery and return questions from your product pages, any time of day.",
    points: [
      "Reads product names, prices and stock status from your shop pages",
      "Explains delivery, cash on delivery and return policies from your own wording",
      "Links visitors straight to the product page they asked about",
      "Hands order problems to your team with the conversation attached",
    ],
  },
  {
    icon: Wrench,
    title: "Service businesses",
    text: "Clinics, agencies, repair shops and consultants answer the same questions every day.",
    points: [
      "Opening hours, prices, locations and what is included",
      "Collects name and phone number when someone wants a booking or a call back",
      "Business hours tell visitors when your team will reply",
    ],
  },
  {
    icon: Laptop,
    title: "Software and SaaS",
    text: "Turn your help center and docs into instant answers, with links to the right article.",
    points: [
      "Trains on documentation and help-center pages",
      "Cites the article each answer came from",
      "Shows which questions your docs do not cover yet",
    ],
  },
  {
    icon: GraduationCap,
    title: "Schools and courses",
    text: "Admissions, fees, schedules and course content answered for students and parents.",
    points: [
      "Upload prospectuses, fee lists and timetables as PDFs or spreadsheets",
      "Voice calls for visitors who prefer to talk, in English or Urdu",
    ],
  },
  {
    icon: HeartPulse,
    title: "Health and first aid information",
    text: "Share course details and general information while sending anything personal to a person.",
    points: [
      "Strict mode declines more readily when the evidence is weak",
      "Hand off sensitive questions to your team",
    ],
  },
  {
    icon: Building2,
    title: "Agencies",
    text: "Build and manage chatbots for several client websites from one workspace.",
    points: [
      "Several chatbots on the Growth and Scale plans",
      "Each chatbot has its own branding, content and allowed domains",
      "Remove ChatGrain branding on Scale or with an add-on",
    ],
  },
];

export default function UseCasesPage() {
  return (
    <SitePage
      eyebrow="Use cases"
      title="Built for businesses that answer the same questions every day."
      intro="Wherever customers ask before they buy, book or sign up, ChatGrain answers from your own content and brings in your team when it matters."
      actions={<PrimaryButton href="/sign-up">Start 3 months free</PrimaryButton>}
      wide
    >
      <section className="home-shell site-section">
        <div className="usecase-grid">
          {cases.map(({ icon: Icon, title, text, points }) => (
            <article key={title} className="feature-card usecase-card">
              <span className="feature-icon"><Icon size={19} aria-hidden /></span>
              <h2>{title}</h2>
              <p>{text}</p>
              <ul className="site-checklist">
                {points.map((point) => <li key={point}><Check size={15} aria-hidden /> {point}</li>)}
              </ul>
            </article>
          ))}
        </div>
      </section>
    </SitePage>
  );
}
