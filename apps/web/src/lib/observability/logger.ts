import pino from "pino";
import { currentRequestId } from "./request-context";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: {
    service: "docent-web",
    environment: process.env.NODE_ENV ?? "development",
  },
  // Stamps every line written while a chat request is being answered with that
  // request's id, which is also returned to the widget and stored on the
  // answer trace. Without it, the lines of one message cannot be told apart
  // from the others interleaved with them in a busy log.
  mixin() {
    const requestId = currentRequestId();
    return requestId ? { requestId } : {};
  },
  redact: {
    paths: [
      "req.headers.authorization",
      "headers.authorization",
      "*.password",
      "*.token",
      "*.secret",
      "*.apiKey",
    ],
    censor: "[REDACTED]",
  },
});
