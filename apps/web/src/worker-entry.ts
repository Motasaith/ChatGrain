import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

import("./lib/observability/worker-sentry")
  .then(({ initializeWorkerSentry }) => {
    initializeWorkerSentry();
    void import("./lib/llm/platform-settings").then(({ startLlmSettingsSync }) =>
      startLlmSettingsSync(),
    );
    return import("./worker");
  })
  .catch((error) => {
    console.error("Failed to start the ChatGrain worker", error);
    process.exitCode = 1;
  });
