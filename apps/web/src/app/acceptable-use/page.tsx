import { LegalPage, legalMetadata } from "@/components/site/legal-page";

export const metadata = legalMetadata("acceptable-use");

export default function Page() {
  return <LegalPage slug="acceptable-use" />;
}
