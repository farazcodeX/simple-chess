import { Chess, type Square } from "chess.js";
import { fenFromEpd, normalizeEpd } from "./epd";
import { chessDbDefaults } from "./graph-types";
import type {
  Graph,
  GraphMove,
  GraphPosition,
  LondonConfig,
  Opening,
} from "./graph-types";
import {
  RequestLimitReached,
  type EvaluationPosition,
  type GameCounts,
  type GamePosition,
  type OpeningSource,
} from "./opening-source";

export interface Deviation {
  epd: string;
  ply: number;
  popularSan: string;
  chosenSan: string;
  share: number;
}

interface Options {
  config: LondonConfig;
  overrides: Readonly<Record<string, string>>;
  openings: ReadonlyMap<string, Opening>;
  source: OpeningSource | OpeningSource<EvaluationPosition>;
  generatedAt: string;
}

interface QueueEntry {
  epd: string;
  ply: number;
  capturedOn?: Square;
}

const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const total = ({ white, draws, black }: GameCounts) => white + draws + black;

export function compareMoves(a: GraphMove, b: GraphMove): number {
  return (
    b.games - a.games ||
    (b.evalCp ?? Number.MIN_SAFE_INTEGER) -
      (a.evalCp ?? Number.MIN_SAFE_INTEGER) ||
    lexical(a.uci, b.uci)
  );
}

function makeMove(
  chess: Chess,
  san: string,
  stats: GameCounts,
  games: number,
  evalCp?: number,
) {
  const move = chess.move(san, { strict: true });
  const result = {
    uci: move.lan,
    san: move.san,
    to: normalizeEpd(chess.fen()),
    games: total(stats),
    share: games ? total(stats) / games : 0,
    white: stats.white,
    draws: stats.draws,
    black: stats.black,
    role: chess.turn() === "b" ? ("main" as const) : ("reply" as const),
    why: "" as const,
    ...(evalCp === undefined ? {} : { evalCp }),
    capturedOn: move.isCapture() || move.isEnPassant() ? move.to : undefined,
  };
  chess.undo();
  return result;
}

const zeroCounts = { white: 0, draws: 0, black: 0 };
type Candidate = ReturnType<typeof makeMove>;

function pickWhite(
  candidates: Candidate[],
  config: LondonConfig,
  capturedOn: Square | undefined,
  evaluation: boolean,
) {
  const eligible = candidates.filter(
    ({ san, capturedOn: target }) =>
      config.whitelistSan.includes(san) ||
      (config.recaptureRule && target !== undefined && target === capturedOn),
  );
  const best = eligible[0];
  const bestScore = best?.evalCp;
  if (!evaluation || bestScore === undefined) return best;

  const tolerance =
    config.chessdb?.whitelistTolerance ?? chessDbDefaults.whitelistTolerance;
  const priority = (move: Candidate) => {
    const index = config.whitelistSan.indexOf(move.san);
    return index < 0 ? config.whitelistSan.length : index;
  };
  return eligible.reduce(
    (preferred, candidate) =>
      candidate.evalCp !== undefined &&
      bestScore - candidate.evalCp <= tolerance &&
      priority(candidate) < priority(preferred)
        ? candidate
        : preferred,
    best,
  );
}

function pickBlack(
  candidates: Candidate[],
  config: LondonConfig,
  evaluation: boolean,
) {
  if (!evaluation) {
    return candidates
      .filter(
        (move) =>
          move.games >= config.minGames && move.share >= config.minShare,
      )
      .slice(0, config.maxRepliesPerNode);
  }
  const bestScore = candidates[0]?.evalCp;
  if (bestScore === undefined) return [];
  const margin = config.chessdb?.replyMargin ?? chessDbDefaults.replyMargin;
  return candidates
    .filter(
      (move) => move.evalCp !== undefined && bestScore - move.evalCp <= margin,
    )
    .slice(0, Math.min(6, config.maxRepliesPerNode));
}

export async function buildGraph({
  config,
  overrides,
  openings,
  source,
  generatedAt,
}: Options) {
  const rootEpd = normalizeEpd(new Chess().fen());
  const queue: QueueEntry[] = [{ epd: rootEpd, ply: 0 }];
  const visited = new Set([rootEpd]);
  const positions = new Map<string, GraphPosition>();
  const deviations: Deviation[] = [];
  let unknownLeaves = 0;
  const unknownLeavesByPly: Record<number, number> = {};
  let truncated = false;
  let requestLimited = false;

  for (const { epd, ply, capturedOn } of queue) {
    const fen = fenFromEpd(epd, ply);
    const chess = new Chess(fen);
    let queried: GamePosition | EvaluationPosition;
    try {
      queried = await source.getPosition(fen);
    } catch (error) {
      if (!(error instanceof RequestLimitReached)) throw error;
      requestLimited = true;
      break;
    }

    const response = queried;
    const evaluated = "status" in response;
    const games = evaluated ? 0 : total(response);
    const node: GraphPosition = {
      fen,
      ply,
      turn: chess.turn(),
      opening: openings.get(epd) ?? null,
      games,
      status: "ok",
      note: "",
      moves: [],
    };
    positions.set(epd, node);
    if (evaluated && response.status !== "ok") {
      if (response.status === "unknown") {
        unknownLeaves++;
        unknownLeavesByPly[ply] = (unknownLeavesByPly[ply] ?? 0) + 1;
        if (node.turn === "w") node.status = "needs_review";
      }
      continue;
    }
    if (ply === config.maxPly || (!evaluated && games < config.minGames))
      continue;

    const candidates = evaluated
      ? response.moves.flatMap(({ san, score }) =>
          score === "??"
            ? []
            : [makeMove(chess, san, zeroCounts, games, score)],
        )
      : response.moves.map(({ san, ...stats }) =>
          makeMove(chess, san, stats, games),
        );
    candidates.sort(compareMoves);
    let selected: Candidate[];
    if (node.turn === "w") {
      const forced = overrides[epd];
      const main = forced
        ? (candidates.find(({ san }) => san === forced) ??
          makeMove(chess, forced, zeroCounts, games))
        : pickWhite(candidates, config, capturedOn, evaluated);
      if (!main) {
        node.status = "needs_review";
        continue;
      }
      selected = [main];
      const popular = candidates[0];
      if (
        !evaluated &&
        popular &&
        popular.uci !== main.uci &&
        popular.share >= 0.4
      ) {
        deviations.push({
          epd,
          ply,
          popularSan: popular.san,
          chosenSan: main.san,
          share: popular.share,
        });
      }
    } else {
      selected = pickBlack(candidates, config, evaluated);
    }

    for (const { capturedOn: target, ...move } of selected) {
      if (!visited.has(move.to)) {
        if (visited.size === config.maxPositions) {
          truncated = true;
          continue;
        }
        queue.push({ epd: move.to, ply: ply + 1, capturedOn: target });
        visited.add(move.to);
      }
      node.moves.push(move);
    }
  }

  if (requestLimited) {
    for (const node of positions.values())
      node.moves = node.moves.filter(({ to }) => positions.has(to));
  }
  const graph: Graph = {
    schemaVersion: 1,
    meta: {
      name: "London System, White",
      rootEpd,
      generatedAt,
      source: source.endpoint,
      statsKind: source.statsKind,
      params: config,
      counts: {
        positions: positions.size,
        moves: [...positions.values()].reduce(
          (sum, node) => sum + node.moves.length,
          0,
        ),
        needsReview: [...positions.values()].filter(
          (node) => node.status === "needs_review",
        ).length,
        deepestPly: Math.max(
          0,
          ...[...positions.values()].map(({ ply }) => ply),
        ),
      },
      truncated,
    },
    positions: Object.fromEntries(
      [...positions].sort(([a], [b]) => lexical(a, b)),
    ),
  };
  deviations.sort((a, b) => b.share - a.share || lexical(a.epd, b.epd));
  return {
    graph,
    deviations,
    requestLimited,
    unknownLeaves,
    unknownLeavesByPly,
  };
}
