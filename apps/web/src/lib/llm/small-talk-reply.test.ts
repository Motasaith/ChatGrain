import { afterEach, describe, expect, it, vi } from "vitest";
import { writeSmallTalkReply } from "./client";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function stubProvider() {
  vi.stubEnv("LLM_PROVIDERS", "");
  vi.stubEnv("LLM_BASE_URL", "https://llm.test/v1");
  vi.stubEnv("LLM_MODEL", "test-model");
}

describe("writeSmallTalkReply", () => {
  it("does not call the model for an empty message", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect(
      await writeSmallTalkReply({ message: "  ", agentName: "A", topics: [] }),
    ).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns null when the provider fails, so the fixed reply is used", async () => {
    stubProvider();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 500 })),
    );
    expect(
      await writeSmallTalkReply({ message: "cool", agentName: "A", topics: [] }),
    ).toBeNull();
  });

  it("returns the written reply and passes the site's topics", async () => {
    stubProvider();
    const fetchSpy = vi.fn(async () =>
      Response.json({
        choices: [{ message: { content: '"Glad that helped! Anything else?"' } }],
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const reply = await writeSmallTalkReply({
      message: "cool",
      agentName: "Shop bot",
      topics: ["Shipping to Pakistan"],
    });
    expect(reply).toBe("Glad that helped! Anything else?");
    const body = JSON.parse(
      (fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(body.messages[0].content).toContain("Shipping to Pakistan");
    expect(body.messages[0].content).toContain("Never state facts");
  });
});
