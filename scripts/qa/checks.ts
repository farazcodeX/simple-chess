import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Chess } from "chess.js";
import { normalizeEpd } from "../../lib/epd";
import type { Check, Graph } from "./model";

export function command(
  bin: string,
  args: string[],
  cwd: string,
  env = process.env,
) {
  const result = spawnSync(bin, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 600_000,
  });
  return {
    code: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    failure: (result.error as NodeJS.ErrnoException | undefined)?.code,
  };
}

const needles =
  /(?:\b(?:lip_|lila_|ghp_|github_pat_|sk-)[A-Za-z0-9_-]{12,}|[A-Za-z0-9_-]{32,})/g;

function secretMatches(line: string): string[] {
  const assigned = /\bLICHESS_TOKEN\s*=\s*["']?([A-Za-z0-9_-][A-Za-z0-9_=-]*)/g;
  const assignmentValues = [...line.matchAll(assigned)]
    .map((match) => match[1])
    .filter(
      (value) => !/^(?:test-token|fixture|YOUR_TOKEN|REDACTED)$/.test(value),
    );
  // Git object IDs and package-lock integrity digests are public content hashes.
  const text = line.replace(/sha(?:1|256|384|512)-[A-Za-z0-9+/=]+/g, "");
  const tokens = [...text.matchAll(needles)]
    .map(([value]) => value)
    .filter(
      (value) =>
        /^(?:lip_|lila_|ghp_|github_pat_|sk-)/.test(value) ||
        (!/^[\da-f]{40,64}$/i.test(value) &&
          /[a-z]/.test(value) &&
          /[A-Z]/.test(value) &&
          /\d/.test(value)),
    );
  return [...new Set([...assignmentValues, ...tokens])];
}

export function redact(text: string) {
  for (const token of new Set(text.split(/\r?\n/).flatMap(secretMatches))) {
    text = text.replaceAll(token, token.slice(0, 4) + "…");
  }
  return text;
}

function npm(args: string[], cwd: string, env = process.env) {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error("Run QA through npm run qa");
  return command(process.execPath, [cli, ...args], cwd, env);
}

function output(result: ReturnType<typeof command>) {
  return `exit ${result.code ?? result.failure ?? "unavailable"}\n${redact([result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n"))}`;
}

export async function scratch<T>(
  action: (path: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "cochess-qa-"));
  try {
    return await action(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function runtime(root: string, dir: string, offline = false) {
  const files = ["package.json", "lib", "scripts/validate.ts"];
  if (offline) files.push("scripts/seed.ts", "data/config", "data/openings");
  for (const file of files)
    await cp(join(root, file), join(dir, file), { recursive: true });
  await mkdir(join(dir, "data"), { recursive: true });
  await symlink(
    join(root, "node_modules"),
    join(dir, "node_modules"),
    "junction",
  );
}

export async function adversarial(
  root: string,
  graph: Graph,
  raw: string,
): Promise<Check[]> {
  return scratch(async (dir) => {
    await runtime(root, dir);
    const file = join(dir, "data", "london-white.json");
    await writeFile(file, raw);
    const baseline = npm(["run", "validate"], dir);
    if (baseline.code !== 0)
      return [
        {
          name: "Validator mutations",
          status: "BLOCKED",
          evidence: `Unmodified copy did not pass npm run validate.\n${output(baseline)}`,
        },
      ];
    const keys = [graph.meta.rootEpd, ...Object.keys(graph.positions)];
    const white = keys.find((key) =>
      graph.positions[key].moves.some((edge) => edge.role === "main"),
    );
    const any = keys.find((key) => graph.positions[key].moves.length);
    const rootEpd = graph.meta.rootEpd;
    const cases: {
      name: string;
      apply?: (copy: Graph) => unknown;
      diagnostic: RegExp;
    }[] = [
      {
        name: "Delete referenced node",
        apply: any
          ? (g) => {
              delete g.positions[g.positions[any].moves[0].to];
            }
          : undefined,
        diagnostic: /Dangling edge/,
      },
      {
        name: "Second White main",
        apply: white
          ? (g) => {
              const node = g.positions[white];
              const alt = node.moves.find((edge) => edge.role === "alt");
              if (alt) alt.role = "main";
              else {
                const existing = node.moves.find(
                  (edge) => edge.role === "main",
                )!;
                const move = new Chess(node.fen)
                  .moves({ verbose: true })
                  .find((candidate) => candidate.lan !== existing.uci)!;
                node.moves.push({
                  ...existing,
                  uci: move.lan,
                  san: move.san,
                  role: "main",
                });
              }
            }
          : undefined,
        diagnostic: /exactly one main/,
      },
      {
        name: "Duplicate UCI",
        apply: any
          ? (g) => {
              const moves = g.positions[any].moves;
              moves.splice(1, 0, {
                ...moves[0],
                role: g.positions[any].turn === "w" ? "alt" : "reply",
              });
            }
          : undefined,
        diagnostic: /Duplicate UCI/,
      },
      {
        name: "Illegal UCI",
        apply: any
          ? (g) => {
              g.positions[any].moves[0].uci = "a1a1";
            }
          : undefined,
        diagnostic: /Invalid move/,
      },
      {
        name: "Wrong target EPD",
        apply: any
          ? (g) => {
              g.positions[any].moves[0].to = rootEpd;
            }
          : undefined,
        diagnostic: /Incorrect target/,
      },
      {
        name: "Wrong ply",
        apply: (g) => {
          g.positions[rootEpd].ply = 1;
        },
        diagnostic: /Ply differs|Ply exceeds/,
      },
      {
        name: "Missing meta",
        apply: (g) => {
          const { schemaVersion, positions } = g;
          return { schemaVersion, positions };
        },
        diagnostic: /"meta"/,
      },
      {
        name: "Broken JSON syntax",
        diagnostic: /JSON|position|property|Unexpected/i,
      },
      {
        name: "Unreachable node",
        apply: (g) => {
          const root = new Chess(g.positions[rootEpd].fen);
          const fresh = root
            .moves({ verbose: true })
            .find((move) => !g.positions[normalizeEpd(move.after)]);
          if (!fresh)
            throw new Error(
              "No unused legal first move to attach as an orphan",
            );
          const epd = normalizeEpd(fresh.after);
          g.positions[epd] = {
            ...g.positions[rootEpd],
            fen: fresh.after,
            ply: 1,
            turn: "b",
            moves: [],
          };
          g.positions = Object.fromEntries(
            Object.entries(g.positions).sort(([a], [b]) =>
              a < b ? -1 : a > b ? 1 : 0,
            ),
          );
        },
        diagnostic: /Unreachable positions/,
      },
    ];
    const checks: Check[] = [];
    for (const test of cases) {
      const name = `Validator · ${test.name}`;
      const copy = structuredClone(graph);
      let mutated: unknown;
      try {
        if (test.apply) mutated = test.apply(copy) ?? copy;
        else if (test.name !== "Broken JSON syntax")
          throw new Error("No suitable edge in the audited graph");
      } catch (error) {
        checks.push({ name, status: "BLOCKED", evidence: String(error) });
        continue;
      }
      await writeFile(
        file,
        mutated === undefined ? "{" : JSON.stringify(mutated),
      );
      const result = npm(["run", "validate"], dir);
      const diagnosed = test.diagnostic.test(result.stderr);
      checks.push({
        name,
        status:
          result.code === null || result.code === 0
            ? "FAIL"
            : diagnosed
              ? "PASS"
              : "WARN",
        evidence: `npm run validate → ${output(result)}${diagnosed ? "" : "\nExpected diagnostic did not match."}`,
      });
    }
    return checks;
  });
}

function normalizedBytes(raw: string) {
  const timestamp = (JSON.parse(raw) as Graph).meta.generatedAt;
  return raw.replace(
    /("generatedAt"\s*:\s*)"[^"]+"/,
    (_match, prefix: string) =>
      prefix + JSON.stringify(timestamp ? "<timestamp>" : timestamp),
  );
}

export async function offline(
  root: string,
  cache: string,
  raw: string,
): Promise<Check[]> {
  return scratch(async (dir) => {
    await runtime(root, dir, true);
    await cp(cache, join(dir, "data", "cache"), { recursive: true });
    const file = join(dir, "data", "london-white.json");
    await writeFile(file, raw);
    const probe = join(dir, "block-network.cjs");
    const marker = join(dir, "network-attempt");
    await writeFile(
      probe,
      `const fs = require("node:fs");
const fail = () => { fs.appendFileSync(${JSON.stringify(marker)}, "attempt\\n"); throw new Error("QA network attempted"); };
globalThis.fetch = fail;
require("undici").fetch = fail;
`,
    );
    const env = {
      ...process.env,
      NODE_OPTIONS: `--require="${probe.replaceAll("\\", "/")}"`,
    };
    const verify = npm(["run", "seed:verify"], dir, env);
    const first = npm(["run", "seed", "--", "--offline"], dir, env);
    const a = await readFile(file, "utf8");
    const second = npm(["run", "seed", "--", "--offline"], dir, env);
    const b = await readFile(file, "utf8");
    const blocked = (result: typeof verify) =>
      /cache miss/i.test(result.stderr);
    const attempts = await readFile(marker, "utf8").catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return "";
      },
    );
    const same =
      first.code === 0 &&
      second.code === 0 &&
      normalizedBytes(a) === normalizedBytes(b);
    return [
      {
        name: "Offline seed verification",
        status: blocked(verify)
          ? "BLOCKED"
          : verify.code === 0
            ? "PASS"
            : "FAIL",
        evidence: "npm run seed:verify → " + output(verify),
      },
      {
        name: "Two offline seeds",
        status:
          blocked(first) || blocked(second)
            ? "BLOCKED"
            : same
              ? "PASS"
              : "FAIL",
        evidence: `npm run seed -- --offline (twice) → ${output(first)}\n${output(second)}\nByte equality excluding generatedAt: ${same}`,
      },
      {
        name: "Offline network guard",
        status: attempts
          ? "FAIL"
          : first.code === 0 && second.code === 0
            ? "PASS"
            : "BLOCKED",
        evidence: attempts
          ? "An instrumented fetch was called."
          : "Global fetch and Undici fetch were preloaded to throw. No requests observed.",
      },
    ];
  });
}

export function hygiene(root: string): Check[] {
  const commits = command("git", ["rev-list", "--max-count=20", "HEAD"], root);
  if (commits.code !== 0)
    return [
      {
        name: "Secret and path scan",
        status: "BLOCKED",
        evidence: "git rev-list failed.",
      },
    ];
  const revisions = commits.stdout.trim().split(/\r?\n/);
  const hits = new Set<string>();
  const paths = new Set<string>();
  const rejectedPath =
    /(?:^|\/)(?:\.env\.local|node_modules(?:\/|$)|data\/cache(?:\/|$))/;
  for (const ref of [undefined, ...revisions]) {
    const ancestry = ref ?? "worktree";
    const listing = ref
      ? command("git", ["ls-tree", "-r", "--name-only", "-z", ref], root)
      : command("git", ["ls-files", "-z"], root);
    const results = command(
      "git",
      [
        "grep",
        "-n",
        "-I",
        "-E",
        "LICHESS_TOKEN[[:space:]]*=|[A-Za-z0-9_-]{32,}|(lip_|lila_|ghp_|github_pat_|sk-)[A-Za-z0-9_-]{12,}",
        ...(ref ? [ref] : []),
        "--",
      ],
      root,
    );
    if (listing.code !== 0 || ![0, 1].includes(results.code ?? -1))
      return [
        {
          name: "Secret and path scan",
          status: "BLOCKED",
          evidence: `Git scan failed at ${ancestry}.`,
        },
      ];
    for (const path of listing.stdout.split("\0"))
      if (rejectedPath.test(path)) paths.add(path);
    for (const line of results.stdout.split(/\r?\n/)) {
      const match = /^(.*?):(\d+):(.*)$/.exec(line);
      if (!match) continue;
      for (const token of secretMatches(match[3])) {
        hits.add(
          `${ref ? match[1].slice(ref.length + 1) : match[1]}:${match[2]}: ${token.slice(0, 4)}…`,
        );
      }
    }
  }
  const pickaxe = command(
    "git",
    ["log", "-20", "--format=%h", "-S", "LICHESS_TOKEN=", "HEAD", "--"],
    root,
  );
  const touched = pickaxe.stdout.trim().split(/\r?\n/).filter(Boolean).length;
  return [
    {
      name: "Secret and path scan",
      status:
        pickaxe.code !== 0
          ? "BLOCKED"
          : hits.size || paths.size
            ? "FAIL"
            : "PASS",
      evidence:
        `git grep -n -I -E scanned the worktree and ${revisions.length} commit snapshots. git log -20 --format=%h -S 'LICHESS_TOKEN=' HEAD -- found ${touched} commit(s). Non-empty assignments and token-like strings: ${hits.size}. Forbidden paths: ${paths.size}.` +
        [...paths, ...hits].map((line) => "\n" + line).join(""),
    },
  ];
}

export async function cleanClone(root: string, commit: string): Promise<Check> {
  return scratch(async (dir) => {
    const clone = join(dir, "checkout");
    const cloned = command(
      "git",
      ["clone", "--quiet", "--no-local", "--no-checkout", root, clone],
      dir,
    );
    if (cloned.code !== 0)
      return {
        name: "Clean clone",
        status: "BLOCKED",
        evidence:
          "git clone --quiet --no-local --no-checkout <repo> <temp>\n" +
          output(cloned),
      };
    const checkedOut = command("git", ["checkout", "--detach", commit], clone);
    if (checkedOut.code !== 0)
      return {
        name: "Clean clone",
        status: "BLOCKED",
        evidence:
          "git checkout --detach <audited commit>\n" + output(checkedOut),
      };
    const install = npm(["ci"], clone);
    if (install.code !== 0)
      return {
        name: "Clean clone",
        status: "BLOCKED",
        evidence: "npm ci\n" + output(install),
      };
    const check = npm(["run", "check"], clone);
    return {
      name: "Clean clone",
      status: check.code === 0 ? "PASS" : "FAIL",
      evidence: `npm run check → exit ${check.code ?? check.failure ?? "unavailable"}\ngit clone --quiet --no-local --no-checkout <repo> <temp>\ngit checkout --detach ${commit}\nnpm ci\n${output(install)}\nnpm run check\n${output(check)}`,
    };
  });
}

export const sha256 = (raw: string) =>
  createHash("sha256").update(raw).digest("hex");
