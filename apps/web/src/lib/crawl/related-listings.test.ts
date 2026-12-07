import { describe, expect, it } from "vitest";
import { extractPage } from "./extract";

const page = (body: string) =>
  `<!doctype html><html><head><title>10 HOURS COURSE (Auto) - Ladies First Driving School</title></head><body><main>${body}</main></body></html>`;

const COURSE = `<h1>10 HOURS COURSE (Auto)</h1>
<p>The 10 Hours Driving Course is designed to help women develop confident, safe and independent driving skills, with patient one-to-one lessons in a calm environment.</p>
<p>Transmission: Auto. Course Duration: 10 Hours. Availability: 1-2 Weeks. £470 / Course</p>`;

describe("extractPage related listings", () => {
  it("drops another course's prices listed under Related Courses", () => {
    const { text } = extractPage(
      page(`${COURSE}
<div class="lfds-related-courses"><h3>Related Courses</h3><div class="grid">
<a href="/15/"><div><h4>15 HOURS COURSE (Manual)</h4><p>£705</p></div></a>
</div></div>`),
      new URL("https://example.co.uk/driving-course/10-hours-course-auto/"),
    );
    expect(text).toContain("£470");
    expect(text).not.toContain("£705");
    expect(text).not.toContain("Related Courses");
  });

  it("drops a 'You may also like' block found by its heading", () => {
    const { text } = extractPage(
      page(`${COURSE}<section><h2>You may also like</h2><ul><li>Gift box £25</li></ul></section>`),
      new URL("https://example.co.uk/p/"),
    );
    expect(text).not.toContain("Gift box");
    expect(text).toContain("£470");
  });

  it("keeps a page's own content that merely mentions related things", () => {
    const { text } = extractPage(
      page(`${COURSE}<h2>Related skills you will learn</h2><p>Parking, roundabouts and motorway driving are all covered in detail during the course.</p>`),
      new URL("https://example.co.uk/p/"),
    );
    expect(text).toContain("roundabouts");
  });
});

describe("extractPage card grids", () => {
  it("keeps each card's price on the same line as its name", () => {
    const card = (price: number, name: string) =>
      `<div class="col pricing-block"><div class="pricing-table"><div class="price-box"><h2><span>£${price}</span><span> / Course</span></h2></div><div class="package-box"><h4>${name}</h4></div><ul><li>Transmission: Manual</li><li>Course Duration: 5</li></ul></div></div>`;
    const { text } = extractPage(
      page(`<h1>Courses</h1><p>Choose the course that suits you best from our full range of driving courses below, each taught by a patient female instructor.</p><div class="row">${card(120, "2 HOURS TRIAL LESSON")}${card(290, "5 HOURS PACKAGE (Manual)")}${card(470, "10 HOURS COURSE (Manual)")}</div>`),
      new URL("https://example.co.uk/courses/"),
    );
    const lines = text.split("\n");
    expect(lines).toContain("£290 / Course | 5 HOURS PACKAGE (Manual) | Transmission: Manual | Course Duration: 5");
    expect(lines.find((line) => line.includes("£470"))).toContain("10 HOURS COURSE (Manual)");
  });

  it("leaves paragraphs of prose alone", () => {
    const paragraph = (index: number) =>
      `<div class="widget"><div><p>Rule ${index}: pupils must give at least three working days of notice to move a lesson, otherwise the full fee is charged.</p><p>Second sentence of rule ${index} that is also long enough to be prose.</p></div></div>`;
    const { text } = extractPage(
      page(`<h1>Policy</h1>${paragraph(1)}${paragraph(2)}${paragraph(3)}`),
      new URL("https://example.co.uk/policy/"),
    );
    expect(text).not.toContain(" | ");
  });
});

describe("extractPage emoji images", () => {
  it("keeps a block of ticked lines drawn with emoji images", () => {
    const tick = `<img class="emoji" role="img" draggable="false" src="https://s.w.org/images/core/emoji/16.0.1/svg/2714.svg" alt="✔️" />`;
    const policy = Array.from(
      { length: 6 },
      (_, index) =>
        `<h3>${index + 1}. Section</h3><p>Lessons in this section follow the usual policy wording, which is long enough to read as an article paragraph for the parser.</p>`,
    ).join("");
    const { text } = extractPage(
      page(`<article><h1>Cancellation Policy</h1>${policy}
<h3>Make Your Payment</h3>
<div><strong>✔️ </strong>Please transfer the remaining balance to this account. <strong>Bank Details:</strong>
<strong>${tick} </strong>Account Name: <strong>School</strong> <strong>${tick} </strong>Sort Code: <strong>20-65-20</strong>
<strong>${tick} </strong>Account Number: <strong>33257258</strong> <strong>${tick} </strong>Bank: <strong>Barclays Bank</strong></div>
<h3>Test Day</h3><p>The fee for the test day covers the time needed for the test itself and nothing else besides.</p></article>`),
      new URL("https://example.co.uk/cancellation-policy/"),
    );
    expect(text).toContain("Sort Code: 20-65-20");
    expect(text).toContain("Barclays Bank");
  });
});

describe("extractPage stylesheet text", () => {
  it("drops CSS kept as text in a hidden div", () => {
    const { text } = extractPage(
      page(`${COURSE}<div style="display:none">body::-webkit-scrollbar { width: 7px; } body::-webkit-scrollbar-track { border-radius: 10px; }</div>`),
      new URL("https://example.co.uk/p/"),
    );
    expect(text).not.toContain("webkit-scrollbar");
    expect(text).toContain("£470");
  });

  it("keeps CSS shown as a code sample", () => {
    const { text } = extractPage(
      page(`${COURSE}<p>Add this rule to your theme to hide the bar on the checkout page of the shop:</p><pre><code>body { overflow: hidden; }</code></pre>`),
      new URL("https://example.co.uk/p/"),
    );
    expect(text).toContain("overflow: hidden");
  });
});
