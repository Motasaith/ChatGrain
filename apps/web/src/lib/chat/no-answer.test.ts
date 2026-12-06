import { describe, expect, it } from "vitest";
import { asksVisitorToChoose, cleanGeneratedAnswer, isLanguageQuestion, labelledContacts, missingContacts, pageLanguageOf, repeatsScopeRefusal, smallTalkKind, verifyContactLinks, visitorFacingName, withCommonPhrasings } from "./answer";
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

  it("keeps links that match the site's own details", () => {
    const answer = "[WhatsApp](https://wa.me/447975579598) or [email](mailto:hello@example.com)";
    expect(verifyContactLinks(answer, source)).toBe(answer);
  });

  it("repairs a mistyped WhatsApp number when the site has exactly one", () => {
    expect(verifyContactLinks("[Message us](https://wa.me/4475579598)", source)).toBe(
      "[Message us](https://wa.me/447975579598)",
    );
    expect(verifyContactLinks("Chat at wa.me/4475579598 today", source)).toBe(
      "Chat at https://wa.me/447975579598 today",
    );
  });

  it("drops a contact link it cannot verify, keeping the label", () => {
    expect(verifyContactLinks("[Call us](tel:+440000000)", "no numbers here")).toBe("Call us");
    expect(verifyContactLinks("[Email](mailto:fake@nowhere.io)", source)).toBe("Email");
  });

  it("leaves ordinary links alone", () => {
    const answer = "See [pricing](https://example.com/pricing).";
    expect(verifyContactLinks(answer, source)).toBe(answer);
  });
});

describe("language question replies", () => {
  it("recognises the question in every script", () => {
    expect(isLanguageQuestion("Can you talk in Urdu?")).toBe(true);
    expect(isLanguageQuestion("کیا آپ اردو میں بات کر سکتے ہیں؟")).toBe(true);
    expect(isLanguageQuestion("What are your prices?")).toBe(false);
  });
});

describe("repeatsScopeRefusal", () => {
  const refusal =
    "I can only help with questions about Wise Technologies RYK and its website. I can assist with their services, articles, or how to get in touch with the team.";

  it("catches the same refusal given twice", () => {
    expect(
      repeatsScopeRefusal(refusal, [
        { role: "user", content: "what's the weather in Lahore today" },
        { role: "assistant", content: refusal },
      ]),
    ).toBe(true);
  });

  it("leaves a first refusal and repeated factual answers alone", () => {
    expect(repeatsScopeRefusal(refusal, [])).toBe(false);
    const fact = "You can call us on +92 300 6705727 or email info@wisetechnologiesryk.com.";
    expect(
      repeatsScopeRefusal(fact, [
        { role: "user", content: "phone number?" },
        { role: "assistant", content: fact },
      ]),
    ).toBe(false);
  });
});

describe("verifyContactLinks: plain email addresses", () => {
  const source = "Email & Phone info@wisetechnologiesryk.com +92 300 6705727";

  it("replaces an address the site never published", () => {
    expect(
      verifyContactLinks("Write to support@wisetechnologiesryk.com about refunds.", source),
    ).toBe("Write to info@wisetechnologiesryk.com about refunds.");
  });

  it("keeps the site's own address", () => {
    const answer = "Email info@wisetechnologiesryk.com and we will reply.";
    expect(verifyContactLinks(answer, source)).toBe(answer);
  });
});

describe("visitorFacingName", () => {
  it("hides dashboard labels and keeps personas", () => {
    expect(visitorFacingName("Nataliecarole's Agent")).toBeNull();
    expect(visitorFacingName("LFDS Agent")).toBeNull();
    expect(visitorFacingName("Support bot")).toBeNull();
    expect(visitorFacingName("Sara")).toBe("Sara");
    expect(visitorFacingName("Wise Tech Support")).toBe("Wise Tech Support");
  });
});

describe("labelledContacts", () => {
  it("takes numbers the site labels and its own emails only", () => {
    const found = labelledContacts([
      {
        url: "https://gionee.pk/refund_returns/",
        content:
          "If damaged, contact us via WhatsApp at 03217354558. Model 2024001234567 ships in 3 days. Email orders@gionee.pk or privacy@automattic.com.",
      },
    ]);
    expect(found.phones).toEqual(["03217354558"]);
    expect(found.emails).toEqual(["orders@gionee.pk"]);
  });

  it("drops a layout step number and merges one number written two ways", () => {
    const found = labelledContacts([
      { url: "https://gionee.pk/", content: "02 WhatsApp support +92 303 664 9400 03 Refund & returns" },
      { url: "https://gionee.pk/about-us/", content: "Real support: message us on WhatsApp at 0303 6649400 if you need help." },
    ]);
    expect(found.phones).toEqual(["+92 303 664 9400"]);
  });
});

describe("asksVisitorToChoose", () => {
  it("spots clarifying questions", () => {
    expect(asksVisitorToChoose("Could you please let me know which product you're referring to?")).toBe(true);
    expect(asksVisitorToChoose("Which pack would you like the link for?")).toBe(true);
    expect(asksVisitorToChoose("It costs PKR 800. Would you like the link?")).toBe(false);
  });
});

describe("cleanGeneratedAnswer: Hindi punctuation", () => {
  it("removes a marker before the danda", () => {
    expect(cleanGeneratedAnswer("यह मुफ्त है [1]।")).toBe("यह मुफ्त है।");
  });
});

describe("withCommonPhrasings", () => {
  it("adds the words sites use for common questions", () => {
    expect(withCommonPhrasings("show me some of your past work")).toContain("portfolio");
    expect(withCommonPhrasings("who are your competitors?")).toContain("alternatives");
    expect(withCommonPhrasings("are you hiring?")).toContain("careers");
  });

  it("leaves other questions unchanged", () => {
    expect(withCommonPhrasings("what is the price of the pack of 4")).toBe("what is the price of the pack of 4");
  });
});
