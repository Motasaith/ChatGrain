/**
 * Replays a customer's real questions and checks the facts in each answer.
 *
 *   npx tsx --tsconfig tsconfig.voice.json scripts/answer-eval.ts --agent=<id> --cases=<file.json> [--retrieval-only] [--only=7,10,28] [--out=<file.json>]
 *
 * `eval.ts` measures whether search finds the right chunk. That missed every
 * failure a customer's tester found: the 10-hour course page was in the pool
 * and the model still said the course did not exist. This runs the whole
 * answer path and checks what the visitor would read.
 *
 * Each case in the file:
 *   { "id": 28, "q": "How much is the 10 hours course?",
 *     "h": [["user", "..."], ["assistant", "..."]],   // optional history
 *     "ev": "10 HOURS COURSE \\(Auto\\)",               // optional: must be in the searched pool
 *     "must": ["470"], "any": ["..."], "not": ["doesn.t offer"],
 *     "soft": true }                                     // optional: report, never fail
 *
 * Patterns are case-insensitive regular expressions. `must` all match, `any`
 * at least one, `not` none. `--retrieval-only` checks `ev` against the search
 * pool and makes no model calls, so it can run on every change. A full run
 * makes roughly three model calls per question.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

type Case = {
  id: number | string;
  q: string;
  h?: Array<["user" | "assistant", string]>;
  ev?: string;
  must?: string[];
  any?: string[];
  not?: string[];
  soft?: boolean;
};

type Outcome = {
  id: Case["id"];
  question: string;
  pass: boolean;
  soft: boolean;
  problems: string[];
  answer?: string;
  grounded?: boolean;
  sources?: string[];
  evidenceRank?: number | null;
  ms: number;
};

function arg(name: string) {
  const found = process.argv.slice(2).find((value) => value.startsWith(`--${name}`));
  if (!found) return undefined;
  const [, value] = found.split("=");
  return value ?? "";
}

const pattern = (source: string) => new RegExp(source, "iu");

function checkAnswer(answer: string, item: Case) {
  const problems: string[] = [];
  const text = answer.trim();
  for (const source of item.must ?? []) {
    if (!pattern(source).test(text)) problems.push(`missing /${source}/`);
  }
  if (item.any?.length && !item.any.some((source) => pattern(source).test(text))) {
    problems.push(`none of ${item.any.map((source) => `/${source}/`).join(" ")}`);
  }
  for (const source of item.not ?? []) {
    if (pattern(source).test(text)) problems.push(`contains /${source}/`);
  }
  return problems;
}

async function main() {
  const agentId = arg("agent");
  const casesPath = arg("cases");
  if (!agentId || !casesPath) {
    console.error(
      "Usage: npx tsx --tsconfig tsconfig.voice.json scripts/answer-eval.ts --agent=<id> --cases=<file.json> [--retrieval-only] [--only=1,2] [--out=<file.json>]",
    );
    process.exitCode = 1;
    return;
  }
  const retrievalOnly = arg("retrieval-only") !== undefined;
  const only = arg("only")?.split(",").map((value) => value.trim()).filter(Boolean);
  let cases = JSON.parse(readFileSync(casesPath, "utf8")) as Case[];
  if (only?.length) cases = cases.filter((item) => only.includes(String(item.id)));

  const { db } = await import("../src/lib/db/client");
  const { agents } = await import("../src/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const { hybridRetrieve } = await import("../src/lib/rag/retrieve");
  const { answerQuestion, asksToCompareOptions, withCommonPhrasings } = await import(
    "../src/lib/chat/answer"
  );

  const [agent] = await db.select().from(agents).where(eq(agents.id, agentId)).limit(1);
  if (!agent) {
    console.error(`No agent with id ${agentId}.`);
    process.exitCode = 1;
    return;
  }

  const outcomes: Outcome[] = [];
  for (const item of cases) {
    const started = performance.now();
    const problems: string[] = [];
    let evidenceRank: number | null | undefined;

    if (item.ev) {
      // The pool the answer step chooses from: wider when the question
      // compares options.
      const hits = await hybridRetrieve(
        agent.id,
        withCommonPhrasings(item.q),
        asksToCompareOptions(item.q) ? 30 : 18,
      );
      const index = hits.findIndex((hit) => pattern(item.ev!).test(`${hit.title}\n${hit.content}`));
      evidenceRank = index < 0 ? null : index + 1;
      if (retrievalOnly && evidenceRank === null) problems.push(`evidence /${item.ev}/ not in pool`);
    }

    let answer: string | undefined;
    let grounded: boolean | undefined;
    let sources: string[] | undefined;
    if (!retrievalOnly) {
      const history = (item.h ?? []).map(([role, content]) => ({ role, content }));
      try {
        const result = await answerQuestion(agent, item.q, history);
        answer = result.answer;
        grounded = result.grounded;
        sources = result.citations.map((citation) => citation.url ?? citation.title);
        problems.push(...checkAnswer(answer, item));
      } catch (error) {
        problems.push(`error: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const outcome: Outcome = {
      id: item.id,
      question: item.q,
      pass: problems.length === 0,
      soft: Boolean(item.soft),
      problems,
      answer,
      grounded,
      sources,
      evidenceRank,
      ms: Math.round(performance.now() - started),
    };
    outcomes.push(outcome);
    const mark = outcome.pass ? "PASS" : outcome.soft ? "soft" : "FAIL";
    const rank = evidenceRank === undefined ? "" : ` ev@${evidenceRank ?? "-"}`;
    console.log(`${mark} #${item.id}${rank} ${outcome.ms}ms  ${item.q}`);
    if (!outcome.pass) {
      for (const problem of problems) console.log(`      ${problem}`);
      if (answer) console.log(`      > ${answer.replace(/\s+/g, " ").slice(0, 400)}`);
    }
  }

  const hard = outcomes.filter((outcome) => !outcome.soft);
  const passed = hard.filter((outcome) => outcome.pass).length;
  const withEvidence = outcomes.filter((outcome) => outcome.evidenceRank !== undefined);
  const inPool = withEvidence.filter((outcome) => outcome.evidenceRank !== null);
  const inTop6 = inPool.filter((outcome) => (outcome.evidenceRank ?? 99) <= 6);
  const times = outcomes.map((outcome) => outcome.ms).sort((a, b) => a - b);
  console.log("");
  console.log(`Passed ${passed}/${hard.length} checked cases (${outcomes.length - hard.length} report-only).`);
  console.log(
    `Evidence in search pool: ${inPool.length}/${withEvidence.length}, in top 6: ${inTop6.length}/${withEvidence.length}.`,
  );
  if (times.length) {
    console.log(
      `Time per question: median ${times[Math.floor(times.length / 2)]}ms, p90 ${times[Math.floor(times.length * 0.9)]}ms.`,
    );
  }
  const out = arg("out");
  if (out) writeFileSync(out, JSON.stringify(outcomes, null, 2));
  if (passed < hard.length) process.exitCode = 1;
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
