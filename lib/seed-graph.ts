import { Chess, type Square } from "chess.js";
import { fenFromEpd, normalizeEpd } from "./epd";
import type {
  Graph,
  GraphMove,
  GraphPosition,
  LondonConfig,
  Opening,
} from "./graph-types";
import {
  explorerEndpoint,
  RequestLimitReached,
  type ExplorerPosition,
} from "./lichess-explorer";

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
  getPosition: (fen: string) => Promise<ExplorerPosition>;
  generatedAt: string;
}

interface QueueEntry {
  epd: string;
  ply: number;
  capturedOn?: Square;
}

const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const total = ({ white, draws, black }: Omit<ExplorerPosition, "moves">) =>
  white + draws + black;

export function compareMoves(a: GraphMove, b: GraphMove): number {
  return b.games - a.games || lexical(a.uci, b.uci);
}

function makeMove(
  chess: Chess,
  san: string,
  stats: Omit<ExplorerPosition, "moves">,
  games: number,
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
    capturedOn: move.isCapture() || move.isEnPassant() ? move.to : undefined,
  };
  chess.undo();
  return result;
}

export async function buildGraph({
  config,
  overrides,
  openings,
  getPosition,
  generatedAt,
}: Options) {
  const rootEpd = normalizeEpd(new Chess().fen());
  const queue: QueueEntry[] = [{ epd: rootEpd, ply: 0 }];
  const visited = new Set([rootEpd]);
  const positions = new Map<string, GraphPosition>();
  const deviations: Deviation[] = [];
  let truncated = false;
  let requestLimited = false;

  for (const { epd, ply, capturedOn } of queue) {
    const fen = fenFromEpd(epd, ply);
    const chess = new Chess(fen);
    let response: ExplorerPosition;
    try {
      response = await getPosition(fen);
    } catch (error) {
      if (!(error instanceof RequestLimitReached)) throw error;
      requestLimited = true;
      break;
    }

    const games = total(response);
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
    if (ply === config.maxPly || games < config.minGames) continue;

    const candidates = response.moves.map(({ san, ...stats }) =>
      makeMove(chess, san, stats, games),
    );
    candidates.sort(compareMoves);
    let selected: typeof candidates;
    if (node.turn === "w") {
      const forced = overrides[epd];
      const main = forced
        ? (candidates.find(({ san }) => san === forced) ??
          makeMove(chess, forced, { white: 0, draws: 0, black: 0 }, games))
        : candidates.find(
            ({ san, capturedOn: target }) =>
              config.whitelistSan.includes(san) ||
              (config.recaptureRule &&
                target !== undefined &&
                target === capturedOn),
          );
      if (!main) {
        node.status = "needs_review";
        continue;
      }
      selected = [main];
      const popular = candidates[0];
      if (popular && popular.uci !== main.uci && popular.share >= 0.4) {
        deviations.push({
          epd,
          ply,
          popularSan: popular.san,
          chosenSan: main.san,
          share: popular.share,
        });
      }
    } else {
      selected = candidates
        .filter(
          (move) =>
            move.games >= config.minGames && move.share >= config.minShare,
        )
        .slice(0, config.maxRepliesPerNode);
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
      source: explorerEndpoint,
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
  return { graph, deviations, requestLimited };
}
