import { describe, expect, it } from "vitest";
import { missingContacts, pageLanguageOf, smallTalkKind } from "./answer";
import type { RetrievalHit } from "@/lib/rag/retrieve";

const page = (title: string, content: string) => ({ title, content }) as RetrievalHit;

describe("smallTalkKind: questions about the assistant's languages", () => {
  it("treats 'can you speak Urdu' as about the assistant, in every script", () => {
    expect(smallTalkKind("Can you speak Urdu?")).toBe("about_assistant");
    expect(smallTalkKind("do you understand hindi")).toBe("about_assistant");
    expect(smallTalkKind("kya aap urdu mein baat kar sakte hain")).toBe("about_assistant");
    expect(smallTalkKind("کیا آپ اردو میں بات کر سکتے ہیں؟")).toBe("about_assistant");
    expect(smallTalkKind("اردو میں بول نہیں سکتے")).toBe("about_assistant");
  });

  it("does not catch real questions that mention a language", () => {
    expect(smallTalkKind("is the course taught in urdu or english for beginners")).toBeNull();
  });
});

describe("pageLanguageOf", () => {
  it("calls Latin-script pages English", () => {
    const hits = [page("Pricing", "Plans start at 20 dollars a month. ".repeat(20))];
    expect(pageLanguageOf(hits)).toBe("English");
  });

  it("is unsure about Urdu pages and about too little text", () => {
    expect(pageLanguageOf([page("قیمتیں", "ہمارے پلان بیس ڈالر سے شروع ہوتے ہیں۔ ".repeat(20))])).toBeNull();
    expect(pageLanguageOf([page("Hi", "short")])).toBeNull();
    expect(pageLanguageOf([])).toBeNull();
  });
});

describe("missingContacts", () => {
  const note =
    "The team can help directly: [message us on WhatsApp](https://wa.me/447000000000) (+44 7000 000000), call 07000 111222, or use https://example.com/contact/";

  it("finds nothing missing when the reply kept every contact", () => {
    const reply =
      "Message us on [WhatsApp](https://wa.me/447000000000) or call +44 7000 000000 or 07000 111222, or see https://example.com/contact/";
    expect(missingContacts(reply, note)).toEqual([]);
  });

  it("lists the contacts the reply dropped", () => {
    const missing = missingContacts("Please call 07000 111222.", note);
    expect(missing).toContain("[message us on WhatsApp](https://wa.me/447000000000)");
    expect(missing.some((item) => item.includes("example.com/contact"))).toBe(true);
    expect(missing.some((item) => item.includes("07000 111222"))).toBe(false);
  });
});

describe("verifyContactLinks", () => {
  const source = "Message us on WhatsApp https://wa.me/447975579598 (+44 7975 579598) or email hello@example.com.";

  it("keeps links that match the site's own details", async () => {
    const { verifyContactLinks } = await import("./answer");
    const answer = "[WhatsApp](https://wa.me/447975579598) or [email](mailto:hello@example.com)";
    expect(verifyContactLinks(answer, source)).toBe(answer);
  });

  it("repairs a mistyped WhatsApp number when the site has exactly one", async () => {
    const { verifyContactLinks } = await import("./answer");
    expect(verifyContactLinks("[Message us](https://wa.me/4475579598)", source)).toBe(
      "[Message us](https://wa.me/447975579598)",
    );
    expect(verifyContactLinks("Chat at wa.me/4475579598 today", source)).toBe(
      "Chat at https://wa.me/447975579598 today",
    );
  });

  it("drops a contact link it cannot verify, keeping the label", async () => {
    const { verifyContactLinks } = await import("./answer");
    expect(verifyContactLinks("[Call us](tel:+440000000)", "no numbers here")).toBe("Call us");
    expect(verifyContactLinks("[Email](mailto:fake@nowhere.io)", source)).toBe("Email");
  });

  it("leaves ordinary links alone", async () => {
    const { verifyContactLinks } = await import("./answer");
    const answer = "See [pricing](https://example.com/pricing).";
    expect(verifyContactLinks(answer, source)).toBe(answer);
  });
});

describe("language question replies", () => {
  it("recognises the question in every script", async () => {
    const { isLanguageQuestion } = await import("./answer");
    expect(isLanguageQuestion("Can you talk in Urdu?")).toBe(true);
    expect(isLanguageQuestion("کیا آپ اردو میں بات کر سکتے ہیں؟")).toBe(true);
    expect(isLanguageQuestion("What are your prices?")).toBe(false);
  });
});
