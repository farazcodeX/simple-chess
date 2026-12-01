import { Chess } from "chess.js";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { chessDbEndpoint } from "../../lib/chessdb";
import { chessDbDefaults } from "../../lib/graph-types";
import { play, type Edge, type Graph, type Overrides } from "./model";

const cacheSchema = z.object({
  status: z.enum(["ok", "unknown", "checkmate", "stalemate"]),
  moves: z.array(
    z.object({
      san: z.string(),
      score: z.union([z.number().int(), z.literal("??")]),
    }),
  ),
});

type Cached = z.infer<typeof cacheSchema>;

export async function readCache(graph: Graph, directory: string) {
  const entries = new Map<string, Cached>();
  let missing = 0;
  for (const [epd, node] of Object.entries(graph.positions)) {
    const url = new URL(chessDbEndpoint);
    url.search = new URLSearchParams({
      action: "queryall",
      board: node.fen,
      json: "1",
    }).toString();
    const hash = createHash("sha256").update(url.href).digest("hex");
    try {
      const result = cacheSchema.parse(
        JSON.parse(
          await readFile(join(directory, `chessdb-${hash}.json`), "utf8"),
        ),
      );
      entries.set(epd, result);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      missing++;
    }
  }
  return { entries, missing };
}

function recapture(
  graph: Graph,
  epd: string,
  edge: Edge,
  incoming: Map<string, { epd: string; edge: Edge }>,
) {
  const prior = incoming.get(epd);
  if (!prior || !graph.meta.params.recaptureRule) return false;
  const black = play(new Chess(graph.positions[prior.epd].fen), prior.edge.uci);
  const white = play(new Chess(graph.positions[epd].fen), edge.uci);
  return (
    (black.isCapture() || black.isEnPassant()) &&
    (white.isCapture() || white.isEnPassant()) &&
    black.to === white.to
  );
}

export function auditChoices(
  graph: Graph,
  overrides: Overrides,
  cache?: Map<string, Cached>,
) {
  const incoming = new Map<string, { epd: string; edge: Edge }>();
  const queue = [graph.meta.rootEpd];
  for (const epd of queue) {
    for (const edge of graph.positions[epd].moves) {
      if (edge.to === graph.meta.rootEpd || incoming.has(edge.to)) continue;
      incoming.set(edge.to, { epd, edge });
      queue.push(edge.to);
    }
  }
  const lineTo = (epd: string) => {
    const reverse: string[] = [];
    let prior = incoming.get(epd);
    while (prior) {
      reverse.push(prior.edge.san);
      prior = incoming.get(prior.epd);
    }
    return reverse.reverse().join(" ");
  };

  const exceptions: string[] = [],
    recaptures: string[] = [],
    tolerance: string[] = [],
    costly: string[] = [],
    scoreIssues: string[] = [],
    selectionIssues: string[] = [];
  const whitelist = graph.meta.params.whitelistSan;
  const limit =
    graph.meta.params.chessdb?.whitelistTolerance ??
    chessDbDefaults.whitelistTolerance;
  for (const [epd, node] of Object.entries(graph.positions)) {
    const main = node.moves.find((edge) => edge.role === "main");
    const isOverride = main?.san === overrides[epd];
    if (main && !whitelist.includes(main.san) && !isOverride) {
      const list = recapture(graph, epd, main, incoming)
        ? recaptures
        : exceptions;
      list.push(`${lineTo(epd)} → ${main.san} | ${epd}`);
    }
    const position = cache?.get(epd);
    if (!position) continue;
    const ranked = position.moves.map(({ san, score }) => {
      const move = new Chess(node.fen).move(san, { strict: true });
      return { san: move.san, uci: move.lan, to: move.after, score };
    });
    const movesByUci = new Map(ranked.map((move) => [move.uci, move]));
    for (const edge of node.moves) {
      const score = movesByUci.get(edge.uci)?.score;
      const expected = typeof score === "number" ? score : undefined;
      if (
        edge.evalCp !== expected ||
        (expected === undefined && !(edge === main && isOverride))
      ) {
        scoreIssues.push(
          `${epd} | ${edge.uci} | saved ${edge.evalCp ?? "absent"} | cache ${score ?? "absent"}`,
        );
      }
    }
    if (!main || main.evalCp === undefined) continue;
    const scored = ranked
      .flatMap((move) =>
        typeof move.score === "number" ? [{ ...move, score: move.score }] : [],
      )
      .sort(
        (a, b) =>
          b.score - a.score || (a.uci < b.uci ? -1 : a.uci > b.uci ? 1 : 0),
      );
    const best = scored[0];
    const eligible = scored.filter(
      (move) =>
        whitelist.includes(move.san) ||
        recapture(graph, epd, { ...main, ...move }, incoming),
    );
    const pureBest = eligible[0];
    if (pureBest && !isOverride) {
      const priorities = [
        ...whitelist,
        ...eligible
          .filter((move) => !whitelist.includes(move.san))
          .map((move) => move.san),
      ];
      const desired = priorities
        .map((san) =>
          eligible.find(
            (move) => move.san === san && pureBest.score - move.score <= limit,
          ),
        )
        .find((move) => move);
      if (desired?.uci !== main.uci) {
        selectionIssues.push(
          `${lineTo(epd)} | saved ${main.san} | expected ${desired?.san ?? "none"} | ${epd}`,
        );
      } else if (pureBest.uci !== main.uci) {
        tolerance.push(
          `${lineTo(epd)} | chosen ${main.san} (${main.evalCp}) | best eligible ${pureBest.san} (${pureBest.score}) | gap ${pureBest.score - main.evalCp} | ${epd}`,
        );
      }
    }
    if (best && best.score - main.evalCp > 40) {
      costly.push(
        `${lineTo(epd)} | ${node.opening?.name ?? "(no opening label)"} | chosen ${main.san} (${main.evalCp}) | best ${best.san} (${best.score}) | gap ${best.score - main.evalCp} | ${epd}`,
      );
    }
  }
  return {
    exceptions,
    recaptures,
    tolerance,
    costly,
    scoreIssues,
    selectionIssues,
  };
}

export function auditLines(graph: Graph, cache?: Map<string, Cached>) {
  const leaves = { unknown: 0, natural: 0, other: 0, unclassified: 0 };
  const unknownByPly: Record<number, { w: number; b: number }> = {};
  const early = new Set<string>();
  for (const [epd, node] of Object.entries(graph.positions)) {
    if (node.moves.length) continue;
    const status = cache?.get(epd)?.status;
    if (status === "unknown") {
      leaves.unknown++;
      const bucket = (unknownByPly[node.ply] ??= { w: 0, b: 0 });
      bucket[node.turn]++;
    } else if (
      new Chess(node.fen).isGameOver() ||
      node.ply === graph.meta.params.maxPly
    )
      leaves.natural++;
    else if (status) leaves.other++;
    else leaves.unclassified++;
    if (
      node.ply < graph.meta.params.maxPly &&
      !new Chess(node.fen).isGameOver()
    )
      early.add(epd);
  }
  const orders = new Map<string, number>();
  const shortest: { san: string; fen: string; ply: number }[] = [];
  const sample: string[] = [];
  let total = 0,
    bf4By5 = 0,
    bf4By7 = 0,
    e3Nf3By9 = 0;
  let seed = 20261201;
  const randomIndex = (size: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * size);
  };
  const san: string[] = [];
  function visit(epd: string) {
    const node = graph.positions[epd];
    if (node.moves.length) {
      for (const edge of node.moves) {
        san.push(edge.san);
        visit(edge.to);
        san.pop();
      }
      return;
    }
    total++;
    const white = san.filter((_, index) => index % 2 === 0);
    const structure = white.map((move) => move.replace(/[+#]$/, ""));
    if (structure.slice(0, 3).includes("Bf4")) bf4By5++;
    if (structure.slice(0, 4).includes("Bf4")) bf4By7++;
    if (
      structure.slice(0, 5).includes("e3") &&
      structure.slice(0, 5).includes("Nf3")
    )
      e3Nf3By9++;
    const order = white.slice(0, 5).join(" ") || "(empty)";
    orders.set(order, (orders.get(order) ?? 0) + 1);
    const line =
      san
        .map((move, index) => (index % 2 ? move : `${index / 2 + 1}.${move}`))
        .join(" ") || "(root)";
    const slot = total <= 12 ? total - 1 : randomIndex(total);
    if (slot < 12) sample[slot] = line;
    if (
      early.has(epd) &&
      (shortest.length < 15 || node.ply < shortest[14].ply)
    ) {
      shortest.push({ san: line, fen: node.fen, ply: node.ply });
      shortest.sort((a, b) => a.ply - b.ply);
      if (shortest.length > 15) shortest.pop();
    }
  }
  visit(graph.meta.rootEpd);
  return {
    total,
    bf4By5,
    bf4By7,
    e3Nf3By9,
    leaves,
    unknownByPly,
    shortest,
    sample,
    orders: [...orders]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "en"))
      .slice(0, 10),
  };
}
