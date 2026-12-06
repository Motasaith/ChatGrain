import { describe, expect, it } from "vitest";
import {
  DEFAULT_LLM_MODEL,
  applyLlmOverrides,
  isRetryableStatus,
  setLlmOverrides,
  llmProviders,
  providersForAgent,
} from "./providers";

const env = (values: Record<string, string>) =>
  values as unknown as NodeJS.ProcessEnv;

describe("llmProviders", () => {
  it("always yields a primary, even with nothing configured", () => {
    const providers = llmProviders(env({}));
    expect(providers).toHaveLength(1);
    expect(providers[0].model).toBe(DEFAULT_LLM_MODEL);
    expect(providers[0].baseUrl).toBe("https://ollama.com/v1");
  });

  it("reads numbered fallbacks in order", () => {
    const providers = llmProviders(
      env({
        LLM_BASE_URL: "https://ollama.com/v1",
        LLM_MODEL: "gemma4:31b",
        LLM_BASE_URL_02: "https://api.groq.com/openai/v1",
        LLM_MODEL_02: "llama-3.3-70b-versatile",
        LLM_API_KEY_02: "gsk_test",
      }),
    );
    expect(providers).toHaveLength(2);
    expect(providers[1].baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(providers[1].model).toBe("llama-3.3-70b-versatile");
  });

  it("stops at a gap rather than skipping past it", () => {
    // _04 without _03 is a configuration mistake. Silently using _04 would
    // hide it until the day the primary went down.
    const providers = llmProviders(
      env({
        LLM_BASE_URL_04: "https://example.com/v1",
        LLM_MODEL_04: "m",
      }),
    );
    expect(providers).toHaveLength(1);
  });

  it("ignores a fallback missing its model or URL", () => {
    // Inheriting the primary's URL would retry the endpoint that just failed.
    expect(
      llmProviders(env({ LLM_API_KEY_02: "key-only" })),
    ).toHaveLength(1);
    expect(
      llmProviders(env({ LLM_BASE_URL_02: "https://x/v1" })),
    ).toHaveLength(1);
  });

  it("allows a fallback with no key, for a self-hosted endpoint", () => {
    const providers = llmProviders(
      env({
        LLM_BASE_URL_02: "http://127.0.0.1:8000/v1",
        LLM_MODEL_02: "local",
      }),
    );
    expect(providers).toHaveLength(2);
    expect(providers[1].apiKey).toBe("");
  });

  it("keeps an old Ollama-only install working", () => {
    const providers = llmProviders(
      env({ OLLAMA_URL: "http://localhost:11434", OLLAMA_MODEL: "gemma4:31b" }),
    );
    expect(providers[0].baseUrl).toBe("http://localhost:11434/v1");
    expect(providers[0].model).toBe("gemma4:31b");
  });

  it("trims a trailing slash so paths do not double up", () => {
    const providers = llmProviders(
      env({ LLM_BASE_URL: "https://api.groq.com/openai/v1/", LLM_MODEL: "m" }),
    );
    expect(providers[0].baseUrl).toBe("https://api.groq.com/openai/v1");
  });

  it("never exposes a key in the label", () => {
    const providers = llmProviders(
      env({
        LLM_BASE_URL_02: "https://x/v1",
        LLM_MODEL_02: "m",
        LLM_API_KEY_02: "gsk_secret",
      }),
    );
    expect(providers[1].label).not.toContain("gsk_secret");
  });
});

describe("isRetryableStatus", () => {
  it("moves on for rate limits and provider faults", () => {
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(500)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
  });

  it("moves on for auth failures, which another key may not have", () => {
    expect(isRetryableStatus(401)).toBe(true);
  });

  it("does not move on for a malformed request", () => {
    // The next provider would reject it identically; only the log would grow.
    expect(isRetryableStatus(400)).toBe(false);
  });

  it("moves on for a model the provider does not serve", () => {
    // 404 is what a vendor returns for a retired or foreign model name, and
    // the next provider may well serve it. Treating it as terminal let one
    // stale model name in the first entry disable generation for the whole
    // chain, which surfaced as answers that copied the source page verbatim
    // rather than as an error.
    expect(isRetryableStatus(404)).toBe(true);
  });
});

describe("providersForAgent", () => {
  const installation = env({
    LLM_BASE_URL: "https://ollama.com/v1",
    LLM_MODEL: "gemma4:31b",
  });

  it("tries the customer's own key first", () => {
    const chain = providersForAgent(
      {
        llmBaseUrl: "https://api.groq.com/openai/v1",
        llmApiKey: "gsk_customer",
        modelName: "llama-3.3-70b-versatile",
      },
      installation,
    );
    expect(chain[0].label).toBe("agent");
    expect(chain[0].apiKey).toBe("gsk_customer");
  });

  it("still falls back to the installation when their quota runs out", () => {
    // BYOK must not mean "no answer once the customer's credits are gone".
    const chain = providersForAgent(
      {
        llmBaseUrl: "https://api.groq.com/openai/v1",
        llmApiKey: "gsk_customer",
        modelName: "llama-3.3-70b-versatile",
      },
      installation,
    );
    expect(chain).toHaveLength(2);
    expect(chain[1].label).toBe("primary");
  });

  it("ignores a half-configured agent rather than sending an empty model", () => {
    expect(
      providersForAgent({ llmBaseUrl: "https://x/v1", modelName: null }, installation),
    ).toHaveLength(1);
  });

  it("puts a chatbot's own model first, on the platform endpoint, with the chain behind it", () => {
    const chain = providersForAgent({ llmBaseUrl: null, modelName: "some-model" }, installation);
    expect(chain.map((entry) => [entry.label, entry.model])).toEqual([
      ["agent_model", "some-model"],
      ["primary", "gemma4:31b"],
    ]);
    expect(chain[0].baseUrl).toBe("https://ollama.com/v1");
  });

  it("adds nothing when the chatbot's model is already in the chain, or empty", () => {
    expect(providersForAgent({ llmBaseUrl: null, modelName: "gemma4:31b" }, installation)).toHaveLength(1);
    expect(providersForAgent({ llmBaseUrl: null, modelName: null }, installation)).toHaveLength(1);
  });
});

describe("admin overrides", () => {
  const twoEntries = llmProviders(
    env({
      LLM_PROVIDERS: "ollama",
      LLM_OLLAMA_BASE_URL: "https://ollama.com/v1",
      LLM_OLLAMA_MODEL: "beam",
      LLM_OLLAMA_API_KEY: "env_main",
      LLM_OLLAMA_MODEL_2: "deepseek",
      LLM_OLLAMA_API_KEY_2: "env_backup",
    }),
  );

  it("replaces the main and backup model and key", () => {
    const chain = applyLlmOverrides(twoEntries, {
      primaryModel: "new-main",
      primaryApiKey: "admin_main",
      backupModel: "new-backup",
    });
    expect(chain.map((entry) => [entry.model, entry.apiKey])).toEqual([
      ["new-main", "admin_main"],
      ["new-backup", "env_backup"],
    ]);
    // The input chain is not modified.
    expect(twoEntries[0].model).toBe("beam");
  });

  it("keeps the .env chain when nothing is set", () => {
    expect(applyLlmOverrides(twoEntries, {})).toEqual(twoEntries);
  });

  it("adds a backup on the main endpoint when the .env has only one entry", () => {
    const one = twoEntries.slice(0, 1);
    const chain = applyLlmOverrides(one, { backupModel: "spare" });
    expect(chain).toHaveLength(2);
    expect(chain[1]).toMatchObject({ model: "spare", apiKey: "env_main", baseUrl: "https://ollama.com/v1" });
  });

  it("applies only to the live configuration, not to an env passed in", () => {
    setLlmOverrides({ primaryModel: "from-admin" });
    try {
      expect(llmProviders(env({ LLM_MODEL: "from-env" }))[0].model).toBe("from-env");
      expect(llmProviders()[0].model).toBe("from-admin");
    } finally {
      setLlmOverrides({});
    }
  });
});

describe("named providers", () => {
  it("uses the order given, not the order declared", () => {
    const chain = llmProviders(
      env({
        LLM_PROVIDERS: "groq,ollama",
        LLM_OLLAMA_BASE_URL: "https://ollama.com/v1",
        LLM_OLLAMA_MODEL: "gemma4:31b",
        LLM_OLLAMA_API_KEY: "olm",
        LLM_GROQ_BASE_URL: "https://api.groq.com/openai/v1",
        LLM_GROQ_MODEL: "llama-3.3-70b-versatile",
        LLM_GROQ_API_KEY: "gsk_a",
      }),
    );
    expect(chain.map((p) => p.label)).toEqual(["groq", "ollama"]);
  });

  it("treats extra keys on one provider as extra quota", () => {
    const chain = llmProviders(
      env({
        LLM_PROVIDERS: "groq",
        LLM_GROQ_BASE_URL: "https://api.groq.com/openai/v1",
        LLM_GROQ_MODEL: "llama-3.3-70b-versatile",
        LLM_GROQ_API_KEY: "gsk_a",
        LLM_GROQ_API_KEY_2: "gsk_b",
        LLM_GROQ_API_KEY_3: "gsk_c",
      }),
    );
    expect(chain).toHaveLength(3);
    expect(chain.map((p) => p.apiKey)).toEqual(["gsk_a", "gsk_b", "gsk_c"]);
    // Same endpoint and model; only the key differs.
    expect(new Set(chain.map((p) => p.model)).size).toBe(1);
    expect(chain[1].label).toBe("groq_2");
  });

  it("lets any entry run a different model", () => {
    const chain = llmProviders(
      env({
        LLM_PROVIDERS: "groq",
        LLM_GROQ_BASE_URL: "https://api.groq.com/openai/v1",
        LLM_GROQ_MODEL: "llama-3.3-70b-versatile",
        LLM_GROQ_API_KEY: "gsk_a",
        LLM_GROQ_API_KEY_2: "gsk_b",
        LLM_GROQ_MODEL_2: "llama-3.1-8b-instant",
      }),
    );
    expect(chain[1].model).toBe("llama-3.1-8b-instant");
    expect(chain[0].model).toBe("llama-3.3-70b-versatile");
  });

  it("supports several keys for several providers at once", () => {
    const chain = llmProviders(
      env({
        LLM_PROVIDERS: "ollama,groq",
        LLM_OLLAMA_BASE_URL: "https://ollama.com/v1",
        LLM_OLLAMA_MODEL: "gemma4:31b",
        LLM_OLLAMA_API_KEY: "olm_a",
        LLM_OLLAMA_API_KEY_2: "olm_b",
        LLM_GROQ_BASE_URL: "https://api.groq.com/openai/v1",
        LLM_GROQ_MODEL: "llama-3.3-70b-versatile",
        LLM_GROQ_API_KEY: "gsk_a",
      }),
    );
    expect(chain.map((p) => p.label)).toEqual(["ollama", "ollama_2", "groq"]);
  });

  it("allows a keyless first entry for a self-hosted endpoint", () => {
    const chain = llmProviders(
      env({
        LLM_PROVIDERS: "local",
        LLM_LOCAL_BASE_URL: "http://127.0.0.1:8000/v1",
        LLM_LOCAL_MODEL: "qwen",
      }),
    );
    expect(chain).toHaveLength(1);
    expect(chain[0].apiKey).toBe("");
  });

  it("skips a named provider missing its URL or model", () => {
    const chain = llmProviders(
      env({
        LLM_PROVIDERS: "broken,groq",
        LLM_BROKEN_API_KEY: "x",
        LLM_GROQ_BASE_URL: "https://api.groq.com/openai/v1",
        LLM_GROQ_MODEL: "llama-3.3-70b-versatile",
        LLM_GROQ_API_KEY: "gsk_a",
      }),
    );
    expect(chain.map((p) => p.label)).toEqual(["groq"]);
  });

  it("stops at a gap in a provider's key numbering", () => {
    const chain = llmProviders(
      env({
        LLM_PROVIDERS: "groq",
        LLM_GROQ_BASE_URL: "https://api.groq.com/openai/v1",
        LLM_GROQ_MODEL: "m",
        LLM_GROQ_API_KEY: "gsk_a",
        LLM_GROQ_API_KEY_3: "gsk_c",
      }),
    );
    expect(chain).toHaveLength(1);
  });

  it("falls back to the older numbered form when none are named", () => {
    // An install that predates this must keep working across a deploy.
    const chain = llmProviders(
      env({ LLM_BASE_URL: "https://ollama.com/v1", LLM_MODEL: "gemma4:31b" }),
    );
    expect(chain[0].label).toBe("primary");
  });

  it("ignores odd characters in a provider name", () => {
    const chain = llmProviders(
      env({
        LLM_PROVIDERS: " my-host ",
        LLM_MY_HOST_BASE_URL: "https://x/v1",
        LLM_MY_HOST_MODEL: "m",
        LLM_MY_HOST_API_KEY: "k",
      }),
    );
    expect(chain).toHaveLength(1);
    expect(chain[0].label).toBe("my-host");
  });
});
