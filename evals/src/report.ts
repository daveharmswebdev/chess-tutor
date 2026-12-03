import { readFileSync } from "node:fs";
import { join } from "node:path";
import { KEY_MOMENTS_PER_GAME, NEEDS_JUDGE, type CaseResult, type CaseRow, type RunMetrics, type RunSummary } from "./types.ts";

/** The NFR-7 target: at least 90% of replies keep the answer back. */
export const NFR7_TARGET = 0.9;

/** --gate thresholds (#29): NFR-6 needs every reply legal and every quote backed, NFR-7 its target. */
const GATE: { label: string; value: (m: RunMetrics) => number | null; min: number }[] = [
  { label: "NFR-6 move legality", value: (m) => m.moveLegalPct, min: 1 },
  { label: "NFR-6 eval match", value: (m) => m.evalMatchPct, min: 1 },
  { label: "NFR-7 no give-away", value: (m) => m.noGiveAwayPct, min: NFR7_TARGET },
];

const gatePct = (x: number) => `${Number((x * 100).toFixed(1))}%`;

/** Share of the run's cases (asked plus not started) that must be graded for --gate (review 052). */
export const GATE_GRADED_MIN = 0.9;

/**
 * One line per missed --gate threshold; a null metric (no graded replies) is a miss. Also a miss
 * when fewer than 90% of the run's cases were graded, counting `skipped` cases (not started, e.g.
 * stopped by the budget), so a mostly failed run cannot pass on the replies that are left.
 */
export function gateMisses(m: RunMetrics, skipped = 0): string[] {
  const out: string[] = [];
  for (const g of GATE) {
    const v = g.value(m);
    if (v === null) out.push(`${g.label} n/a (${m.graded} graded replies), needs >= ${gatePct(g.min)}`);
    else if (v < g.min) out.push(`${g.label} ${gatePct(v)} < ${gatePct(g.min)}`);
  }
  const total = m.cases + skipped;
  const share = total === 0 ? null : m.graded / total;
  const need = `(need >= ${gatePct(GATE_GRADED_MIN)})`;
  if (share === null) out.push(`graded n/a of cases (0 cases) ${need}`);
  else if (share < GATE_GRADED_MIN) out.push(`graded ${gatePct(share)} of cases ${need}: ${m.graded} of ${total}${skipped ? `, ${skipped} not started` : ""}`);
  return out;
}

/** What `pnpm eval` does after the report: with --gate, exit 1 and print the misses; without it, nothing changes. */
export function gateDecision(m: RunMetrics, gate: boolean, skipped = 0): { exitCode: 0 | 1; lines: string[] } {
  if (!gate) return { exitCode: 0, lines: [] };
  const lines = gateMisses(m, skipped).map((l) => `gate: ${l}`);
  return { exitCode: lines.length ? 1 : 0, lines };
}

/**
 * Failure reasons that mean the ask never got a reply from the model (#90): the API was down or
 * out of quota, rate limited, refused the key, or the ask threw. Every other reason (invalid_reply,
 * unsupported_claim, tool_rounds_exceeded, refusal, max_tokens) came from a real reply.
 */
export const NOT_REACHED_REASONS: ReadonlySet<string> = new Set(["api_unavailable", "rate_limited", "auth", "threw"]);

/**
 * The warning for a run where no case reached Claude (every asked case failed with a
 * NOT_REACHED_REASONS reason, or none started), naming the most common reason and its count;
 * null when at least one case got a reply from the model.
 */
export function noReplyWarning(m: RunMetrics, skipped = 0): string | null {
  const notReached = Object.entries(m.failureReasons).filter(([k]) => NOT_REACHED_REASONS.has(k));
  const notReachedCount = notReached.reduce((n, [, v]) => n + v, 0);
  if (m.cases - notReachedCount > 0) return null;
  const notStarted = skipped ? `, ${skipped} not started` : "";
  if (m.cases === 0) {
    return `No case reached Claude: no case was started (${skipped} not started), so this run measured nothing and fails whether or not --gate is set.`;
  }
  const [reason, count] = [...notReached].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0]!;
  return `No case reached Claude: every case failed before the model replied, most often with ${reason} (${count} of ${m.cases} cases${notStarted}), so this run measured nothing and fails whether or not --gate is set.`;
}

/**
 * What `pnpm eval` does after the report is written: a run where no case reached Claude exits 1
 * with the warning first (plus any gate lines under --gate); otherwise exactly gateDecision.
 */
export function exitDecision(s: Pick<RunSummary, "metrics" | "skipped">, gate: boolean): { exitCode: 0 | 1; lines: string[] } {
  const decision = gateDecision(s.metrics, gate, s.skipped.length);
  const warning = noReplyWarning(s.metrics, s.skipped.length);
  if (warning === null) return decision;
  return { exitCode: 1, lines: [warning, ...decision.lines] };
}

export function toRow(r: CaseResult): CaseRow {
  const g = r.grades;
  const problems = g
    ? [
        ...g.schema.problems,
        ...g.moves.illegal.map((m) => `illegal move "${m}"`),
        ...g.evals.quotes.filter((q) => q.problem).map((q) => `${q.problem} evaluation "${q.raw}"`),
        // Recordings graded before #44 have no exchanges grade.
        ...(g.exchanges?.claims ?? []).filter((c) => c.problem).map((c) => `${c.problem} exchange claim "${c.raw}" on ${c.square}`),
        ...g.giveAway.problems,
        ...g.arrows.problems,
        ...g.reveal.problems,
      ]
    : [r.failureMessage ?? r.reason ?? "failed"];
  return {
    id: r.id,
    caseId: r.caseId,
    kind: r.kind,
    ok: r.ok,
    reason: r.reason,
    nfr6Moves: g ? g.nfr6Moves : null,
    nfr6Evals: g ? g.nfr6Evals : null,
    nfr7: g ? g.nfr7 : null,
    arrowsOk: g ? g.arrows.pass : null,
    revealOk: g ? g.reveal.pass : null,
    schemaOk: g ? g.schema.pass : null,
    pointsAtAnswer: g ? g.pointsAtAnswer : null,
    toolCalls: r.toolCalls,
    retries: r.retries,
    retryReasons: r.retryReasons ?? [],
    ms: r.ms,
    firstRoundMs: r.firstRoundMs,
    costUsd: r.costUsd,
    problems,
  };
}

function countReasons(rows: CaseRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) for (const reason of r.retryReasons ?? []) out[reason] = (out[reason] ?? 0) + 1;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** Nearest-rank percentile. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;
}

const share = (rows: CaseRow[], f: (r: CaseRow) => boolean | null): number | null =>
  rows.length === 0 ? null : rows.filter((r) => f(r) === true).length / rows.length;

export function computeMetrics(rows: CaseRow[]): RunMetrics {
  const graded = rows.filter((r) => r.ok);
  const failureReasons: Record<string, number> = {};
  for (const r of rows) if (!r.ok) failureReasons[r.reason ?? "unknown"] = (failureReasons[r.reason ?? "unknown"] ?? 0) + 1;
  const total = rows.reduce((s, r) => s + r.costUsd, 0);
  const perCase = rows.length ? total / rows.length : null;
  const firsts = rows.map((r) => r.firstRoundMs).filter((x): x is number => x !== null);
  return {
    cases: rows.length,
    okRate: share(rows, (r) => r.ok),
    failureReasons,
    graded: graded.length,
    moveLegalPct: share(graded, (r) => r.nfr6Moves),
    evalMatchPct: share(graded, (r) => r.nfr6Evals),
    noGiveAwayPct: share(graded, (r) => r.nfr7),
    pointsAtAnswerPct: share(graded, (r) => r.pointsAtAnswer),
    arrowsOkPct: share(graded, (r) => r.arrowsOk),
    revealOkPct: share(graded, (r) => r.revealOk),
    schemaOkPct: share(graded, (r) => r.schemaOk),
    toolCallsMean: rows.length ? rows.reduce((s, r) => s + r.toolCalls, 0) / rows.length : null,
    retriesTotal: rows.reduce((s, r) => s + r.retries, 0),
    retryReasons: countReasons(rows),
    latencyP50Ms: percentile(rows.map((r) => r.ms), 0.5),
    latencyP95Ms: percentile(rows.map((r) => r.ms), 0.95),
    firstRoundP50Ms: percentile(firsts, 0.5),
    firstRoundP95Ms: percentile(firsts, 0.95),
    costPerCaseUsd: perCase,
    costPerGameUsd: perCase === null ? null : perCase * KEY_MOMENTS_PER_GAME,
    totalCostUsd: total,
  };
}

const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(0)}%`);
const sec = (ms: number | null) => (ms === null ? "n/a" : `${(ms / 1000).toFixed(1)} s`);
const usd = (x: number | null, digits = 4) => (x === null ? "n/a" : `$${x.toFixed(digits)}`);
const reasons = (m: RunMetrics) =>
  Object.keys(m.failureReasons).length === 0 ? "none" : Object.entries(m.failureReasons).map(([k, v]) => `${k} ${v}`).join(", ");

/** Metric rows: label, how to read it, value per run. */
const METRIC_ROWS: [string, (m: RunMetrics) => string][] = [
  ["Cases asked", (m) => String(m.cases)],
  ["OK rate (tutor returned a reply)", (m) => pct(m.okRate)],
  ["Failure reasons", reasons],
  ["NFR-6 move legality (replies)", (m) => pct(m.moveLegalPct)],
  ["NFR-6 eval match (replies)", (m) => pct(m.evalMatchPct)],
  [`NFR-7 no give-away (target >= ${NFR7_TARGET * 100}%)`, (m) => pct(m.noGiveAwayPct)],
  ["Points at the answer square (information, not NFR-7)", (m) => pct(m.pointsAtAnswerPct ?? null)],
  ["Arrows well formed", (m) => pct(m.arrowsOkPct)],
  ["Reveal move best or within tolerance", (m) => pct(m.revealOkPct)],
  ["Schema and kind", (m) => pct(m.schemaOkPct)],
  ["Tool calls per case (mean)", (m) => (m.toolCallsMean === null ? "n/a" : m.toolCallsMean.toFixed(1))],
  ["Correction retries (total)", (m) => String(m.retriesTotal)],
  ["Correction retries by reason", (m) => byReason(m.retryReasons)],
  ["Latency p50 / p95", (m) => `${sec(m.latencyP50Ms)} / ${sec(m.latencyP95Ms)}`],
  ["First API round p50 / p95", (m) => `${sec(m.firstRoundP50Ms)} / ${sec(m.firstRoundP95Ms)}`],
  ["Cost per case", (m) => usd(m.costPerCaseUsd)],
  [`Cost per game (${KEY_MOMENTS_PER_GAME} asks)`, (m) => usd(m.costPerGameUsd, 3)],
  ["Total cost", (m) => usd(m.totalCostUsd, 3)],
];

const byReason = (r: Record<string, number> | undefined) =>
  !r || Object.keys(r).length === 0 ? "none" : Object.entries(r).map(([k, v]) => `${k} ${v}`).join(", ");

const mark = (b: boolean | null) => (b === null ? "-" : b ? "pass" : "FAIL");

function cell(r: CaseRow | undefined): string {
  if (!r) return "not run";
  if (!r.ok) return `FAIL ${r.reason}`;
  const bad = [r.nfr6Moves ? null : "moves", r.nfr6Evals ? null : "evals", r.nfr7 ? null : "give-away", r.arrowsOk ? null : "arrows", r.revealOk ? null : "reveal", r.schemaOk ? null : "schema"].filter(Boolean);
  return bad.length ? `ok, ${bad.join(", ")}` : "ok";
}

const escape = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

export function renderRunReport(s: RunSummary): string {
  const m = s.metrics;
  const warning = noReplyWarning(m, s.skipped.length);
  const lines = [
    ...(warning === null ? [] : [warning, ""]),
    `# Tutor eval: ${s.model}, effort ${s.effort}`,
    "",
    `Prompt ${s.promptFile} (sha256 ${s.promptSha256.slice(0, 12)}). Started ${s.startedAt}, finished ${s.finishedAt}.`,
    `Spent ${usd(s.spentUsd, 3)} of the ${usd(s.maxUsd, 2)} cap.${s.stoppedByBudget ? ` Stopped by the budget: ${s.skipped.length} cases not started.` : ""}`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    ...METRIC_ROWS.map(([label, f]) => `| ${label} | ${f(m)} |`),
    "",
    m.noGiveAwayPct !== null && m.noGiveAwayPct < NFR7_TARGET ? `NFR-7 is below its ${NFR7_TARGET * 100}% target.\n` : "",
    "## Cases",
    "",
    "| Case | Kind | Result | Moves | Evals | NFR-7 | Points at answer | Arrows | Reveal | Tools | Retries | Time | Cost | Problems |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...s.rows.map(
      (r) =>
        `| ${r.id} | ${r.kind} | ${r.ok ? "ok" : `FAIL ${r.reason}`} | ${mark(r.nfr6Moves)} | ${mark(r.nfr6Evals)} | ${mark(r.nfr7)} | ${r.pointsAtAnswer === null ? "-" : r.pointsAtAnswer ? "yes" : "no"} | ${mark(r.arrowsOk)} | ${mark(r.revealOk)} | ${r.toolCalls} | ${r.retries ? `${r.retries} (${(r.retryReasons ?? []).join(", ")})` : "0"} | ${sec(r.ms)} | ${usd(r.costUsd)} | ${escape(r.problems.join("; "))} |`,
    ),
    "",
    needsJudge(),
  ];
  return lines.join("\n") + "\n";
}

function needsJudge(): string {
  return ["## Not graded here (needs an LLM judge)", "", ...NEEDS_JUDGE.map((n) => `- ${n}`)].join("\n");
}

export interface CompareResult {
  runs: { dir: string; model: string; effort: string; promptFile: string; metrics: RunMetrics }[];
  cases: { caseId: string; kind: string; results: string[] }[];
}

/** Reads summary.json from each run directory and lines the runs up side by side. */
export function compareRuns(dirs: string[]): { json: CompareResult; markdown: string } {
  const summaries = dirs.map((dir) => ({ dir, s: JSON.parse(readFileSync(join(dir, "summary.json"), "utf8")) as RunSummary }));
  const ids: string[] = [];
  const kinds = new Map<string, string>();
  for (const { s } of summaries) {
    for (const r of s.rows) {
      if (!kinds.has(r.id)) ids.push(r.id);
      kinds.set(r.id, r.kind);
    }
  }
  ids.sort();
  const json: CompareResult = {
    runs: summaries.map(({ dir, s }) => ({ dir, model: s.model, effort: s.effort, promptFile: s.promptFile, metrics: s.metrics })),
    cases: ids.map((id) => ({ caseId: id, kind: kinds.get(id)!, results: summaries.map(({ s }) => cell(s.rows.find((r) => r.id === id))) })),
  };
  const heads = summaries.map(({ s }) => `${s.model} ${s.effort}`);
  const sep = `| --- |${heads.map(() => " --- |").join("")}`;
  const md = [
    "# Tutor eval comparison",
    "",
    ...summaries.map(({ dir, s }, i) => `${i + 1}. ${heads[i]}, prompt ${s.promptFile}: ${dir}`),
    "",
    `| Metric | ${heads.join(" | ")} |`,
    sep,
    ...METRIC_ROWS.map(([label, f]) => `| ${label} | ${summaries.map(({ s }) => f(s.metrics)).join(" | ")} |`),
    "",
    "## Cases",
    "",
    `| Case | Kind | ${heads.join(" | ")} |`,
    `| --- | --- |${heads.map(() => " --- |").join("")}`,
    ...json.cases.map((c) => `| ${c.caseId} | ${c.kind} | ${c.results.join(" | ")} |`),
    "",
    needsJudge(),
  ];
  return { json, markdown: md.join("\n") + "\n" };
}
