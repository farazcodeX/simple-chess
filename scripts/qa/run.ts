import { readFile, writeFile } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { overridesSchema } from "../../lib/graph-types";
import { chessDbEndpoint } from "../../lib/chessdb";
import {
  adversarial,
  cleanClone,
  command,
  hygiene,
  offline,
  redact,
  sha256,
} from "./checks";
import { auditGraph, parseGraph, type Check, type Graph } from "./model";
import { auditChoices, auditLines, readCache } from "./repertoire";

const list = (items: string[]) => (items.length ? items.join("\n") : "None.");
const detail = (title: string, items: string[]) =>
  `${title} (${items.length})\n${list(items)}`;
const pct = (n: number, total: number) =>
  total ? `${((100 * n) / total).toFixed(2)}%` : "n/a";
const names = [
  "Independent integrity",
  "Evaluation scores",
  "Whitelist and recaptures",
  "London lines and SAN samples",
  "Score ranking audit",
  "Leaf classification",
  "Validator mutations",
  "Offline seed verification",
  "Two offline seeds",
  "Offline network guard",
];

export function verdict(checks: Check[]) {
  if (checks.some(({ status }) => status === "BLOCKED")) return "PROVISIONAL";
  return checks.some(({ status }) => status === "FAIL" || status === "WARN")
    ? "NOT READY"
    : "READY for M1";
}

async function run() {
  const { values } = parseArgs({
    options: {
      "cache-dir": { type: "string", default: "data/cache" },
      graph: { type: "string", default: "data/london-white.json" },
      mocked: { type: "boolean" },
    },
  });
  const root = process.cwd();
  const sha = command("git", ["rev-parse", "HEAD"], root);
  if (sha.code !== 0) throw new Error("Run QA from the repository root");
  const commit = sha.stdout.trim();
  const graphPath = resolve(root, values.graph);
  const cacheDir = resolve(root, values["cache-dir"]);
  const checks: Check[] = [];
  const add = (name: string, status: Check["status"], evidence: string) =>
    checks.push({ name, status, evidence: redact(evidence) });
  const blocked = (items: string[], why: string) =>
    items.forEach((name) => add(name, "BLOCKED", why));
  let graph: Graph | undefined;
  let raw = "";
  let kind = values.mocked ? "Mocked (explicit fixture run)" : "Unavailable";
  try {
    raw = await readFile(graphPath, "utf8");
    graph = parseGraph(raw);
  } catch (error) {
    add(
      "Graph provenance",
      (error as NodeJS.ErrnoException).code === "ENOENT" ? "BLOCKED" : "FAIL",
      (error as NodeJS.ErrnoException).code === "ENOENT"
        ? `Graph absent at ${graphPath}`
        : String(error),
    );
  }

  if (!graph) blocked(names, "A readable, schema-valid graph is required.");
  else {
    const { meta } = graph;
    const candidate =
      meta.source === chessDbEndpoint && meta.statsKind === "evaluation";
    const canonical = command(
      "git",
      ["show", "HEAD:data/london-white.json"],
      root,
    );
    const tracked =
      canonical.code === 0 &&
      canonical.stdout.replace(/\r\n/g, "\n") === raw.replace(/\r\n/g, "\n");
    const sourceReport = command(
      "git",
      ["show", "HEAD:docs/M0-REPORT.md"],
      root,
    ).stdout;
    const liveReport =
      sourceReport
        .split(/^## Live ChessDB acceptance\s*$/m)
        .at(-1)
        ?.trim() ?? "";
    const hasLiveReport =
      /^## Live ChessDB acceptance\s*$/m.test(sourceReport) &&
      /Seed summary/.test(liveReport) &&
      /Graph bytes match apart from meta\.generatedAt/.test(liveReport) &&
      new RegExp(
        `Validated\\s+${meta.counts.positions}\\s+positions\\s+and\\s+${meta.counts.moves}\\s+moves`,
      ).test(liveReport);
    const fixture =
      values.mocked ||
      (!hasLiveReport &&
        meta.counts.positions <= 5 &&
        meta.counts.deepestPly <= 3);
    kind = fixture
      ? "Mocked or fixture-sized (live provenance unverified)"
      : "Live ChessDB candidate";
    if (candidate && !fixture && tracked && hasLiveReport)
      kind = "Live ChessDB (committed graph and matching live report)";
    add(
      "Graph provenance",
      !candidate
        ? "FAIL"
        : fixture || !tracked || !hasLiveReport
          ? "BLOCKED"
          : "PASS",
      `${kind}. source=${meta.source}, statsKind=${meta.statsKind ?? "absent"}, generatedAt=${meta.generatedAt}\nGraph SHA-256 ${sha256(raw)}. Matches committed graph (ignoring checkout line endings): ${tracked}. Corroborating live report: ${hasLiveReport}.`,
    );
    const integrity = auditGraph(graph);
    const branching = Object.fromEntries(
      Object.entries(integrity.branching).map(([side, b]) => [
        side,
        {
          ...b,
          mean: b.nodes ? (b.edges / b.nodes).toFixed(2) : "n/a",
          expandedMean: b.expanded ? (b.edges / b.expanded).toFixed(2) : "n/a",
        },
      ]),
    );
    add(
      "Independent integrity",
      integrity.issues.length ? "FAIL" : "PASS",
      `${integrity.count} positions; ${integrity.moves} moves; maximum ply ${integrity.deepest}.\nNodes per ply ${JSON.stringify(integrity.perPly)}\nBranching ${JSON.stringify(branching)}\n${detail("Integrity errors", integrity.issues)}`,
    );

    await adversarial(root, graph, raw).then(
      (results) => checks.push(...results),
      (error) => add("Validator mutations", "BLOCKED", String(error)),
    );
    const cacheDependent = [
      "Offline seed verification",
      "Two offline seeds",
      "Offline network guard",
    ];
    let book: Awaited<ReturnType<typeof readCache>> | undefined;
    let cacheIssue = "ChessDB evaluation graph required.";
    if (candidate) {
      try {
        book = await readCache(graph, cacheDir);
        cacheIssue = book.missing
          ? `${book.missing} of ${integrity.count} required ChessDB cache entries missing in ${cacheDir}.`
          : "";
      } catch (error) {
        cacheIssue = `Cannot read ChessDB cache: ${String(error)}`;
      }
    }
    let completeCache = book && !cacheIssue ? book.entries : undefined;
    if (!completeCache) blocked(cacheDependent, cacheIssue);
    else
      await offline(root, cacheDir, raw).then(
        (results) => checks.push(...results),
        (error) => blocked(cacheDependent, String(error)),
      );

    if (integrity.issues.length) {
      blocked(
        [
          "Evaluation scores",
          "Whitelist and recaptures",
          "London lines and SAN samples",
          "Score ranking audit",
          "Leaf classification",
        ],
        "Graph integrity errors prevent a reliable traversal.",
      );
    } else {
      const currentOverrides = overridesSchema.parse(
        JSON.parse(await readFile("data/config/overrides.json", "utf8")),
      );
      let choices = auditChoices(graph, currentOverrides);
      if (completeCache) {
        try {
          choices = auditChoices(graph, currentOverrides, completeCache);
        } catch (error) {
          cacheIssue = `Cannot replay ChessDB candidates: ${String(error)}`;
          completeCache = undefined;
        }
      }
      add(
        "Whitelist and recaptures",
        choices.exceptions.length ? "FAIL" : "PASS",
        detail("Unexplained White moves", choices.exceptions) +
          "\n" +
          detail("Recapture exceptions", choices.recaptures),
      );
      const coverage = auditLines(graph, completeCache);
      const scores = detail("Moves missing evalCp", integrity.missingEval);
      add(
        "Evaluation scores",
        !completeCache
          ? "BLOCKED"
          : choices.scoreIssues.length
            ? "FAIL"
            : "PASS",
        scores +
          "\n" +
          (cacheIssue ||
            detail("Score mismatches against cache", choices.scoreIssues)),
      );
      add(
        "Score ranking audit",
        !completeCache
          ? "BLOCKED"
          : choices.selectionIssues.length
            ? "FAIL"
            : choices.costly.length
              ? "WARN"
              : "PASS",
        cacheIssue ||
          detail("Unexpected White choices", choices.selectionIssues) +
            "\n" +
            detail("White tolerance choices", choices.tolerance) +
            "\n" +
            detail(
              "White choices more than 40 points below best",
              choices.costly,
            ),
      );
      const totalLeaves = Object.values(coverage.leaves).reduce(
        (sum, count) => sum + count,
        0,
      );
      const leafCounts = Object.entries(coverage.leaves)
        .map(([key, count]) => `${key}: ${count} (${pct(count, totalLeaves)})`)
        .join(", ");
      add(
        "Leaf classification",
        !completeCache
          ? "BLOCKED"
          : coverage.leaves.unknown || coverage.leaves.other
            ? "WARN"
            : "PASS",
        `${cacheIssue ? cacheIssue + "\n" : ""}${totalLeaves} unique leaves. ${leafCounts}.\nUnknown leaves by ply and side ${JSON.stringify(coverage.unknownByPly)}`,
      );
      const reviews = Object.entries(graph.positions)
        .filter(([, node]) => node.status === "needs_review")
        .map(([epd, node]) => `ply ${node.ply} | ${epd}`);
      add(
        "London lines and SAN samples",
        reviews.length ? "WARN" : "PASS",
        [
          `${coverage.total} distinct root-to-leaf paths. Bf4 by ply 5 ${pct(coverage.bf4By5, coverage.total)} (${coverage.bf4By5}); by ply 7 ${pct(coverage.bf4By7, coverage.total)} (${coverage.bf4By7}); e3 and Nf3 by ply 9 ${pct(coverage.e3Nf3By9, coverage.total)} (${coverage.e3Nf3By9}).`,
          detail(
            "Most common first-five White orders (short lines retain their actual prefix)",
            coverage.orders.map(([order, count]) => `${count} | ${order}`),
          ),
          detail(
            "Shortest early endings",
            coverage.shortest.map(
              ({ san, fen, ply }) => `ply ${ply} | ${san} | ${fen}`,
            ),
          ),
          detail("Sample paths (seed 20261201)", coverage.sample),
          detail("needs_review nodes", reviews),
        ].join("\n"),
      );
    }
  }

  checks.push(...hygiene(root));
  checks.push(await cleanClone(root, commit));
  const readme = await readFile("README.md", "utf8");
  const documented = [
    "npm ci",
    "npm run seed -- --max-requests 20",
    "npm run seed -- --resume",
    "npm run seed:verify",
    "npm run validate",
    "npm run check",
    "npm run qa",
  ].every((step) => readme.includes(step));
  add(
    "README instructions",
    documented ? "PASS" : "FAIL",
    documented
      ? "README lists the live seed, verification, validation, check, and local QA commands. Validator and offline commands are exercised in scratch copies when inputs exist. QA never calls the live seed."
      : "One or more required commands are absent from README.md.",
  );

  const decision = verdict(checks);
  const output = (text: string) => redact(text).replace(/\|/g, "\\|");
  const table = [
    "| Check | Status | Evidence |",
    "| --- | --- | --- |",
    ...checks.map(
      ({ name, status, evidence }) =>
        `| ${name} | ${status} | ${output(evidence.split("\n")[0])} |`,
    ),
  ].join("\n");
  const order = { FAIL: 0, BLOCKED: 1, WARN: 2, PASS: 3 };
  const recommendations = {
    FAIL: "Fix and rerun",
    BLOCKED: "Investigate and supply the missing evidence",
    WARN: "Investigate before accepting",
    PASS: "Accept",
  };
  const findings = checks
    .filter(({ status }) => status !== "PASS")
    .sort((a, b) => order[a.status] - order[b.status]);
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const report = [
    "# Milestone 0 QA",
    `- Audited commit \`${commit}\`\n- Graph ${kind}\n- Date ${date} (Asia/Tehran)\n- Blocked checks ${
      checks
        .filter(({ status }) => status === "BLOCKED")
        .map(({ name }) => name)
        .join(", ") || "none"
    }\n- Verdict **${decision}**`,
    "## Checks\n\n" + table,
    "## Findings and recommendations\n\n" +
      (findings
        .map(
          ({ name, status }) =>
            `- **${status} — ${name}.** ${recommendations[status]}.`,
        )
        .join("\n") || "All checks passed."),
    "## Evidence\n\n" +
      checks
        .map(
          ({ name, evidence }) =>
            `### ${name}\n\n\`\`\`text\n${redact(evidence)}\n\`\`\``,
        )
        .join("\n\n"),
  ].join("\n\n");
  const file = resolve("docs/M0-QA.md");
  await writeFile(file, report + "\n", "utf8");
  console.log(`${table}\n\n${decision}\nReport: ${relative(root, file)}`);
  if (
    checks.some(({ status }) => status === "FAIL") ||
    decision === "NOT READY"
  )
    process.exitCode = 1;
}

if (require.main === module)
  run().catch((error: unknown) => {
    console.error(redact(String(error)));
    process.exitCode = 1;
  });
