import { z } from "zod";
import {
  CachedPositionClient,
  type PositionClientOptions,
} from "./cached-position-client";
import type { EvaluationPosition, OpeningSource } from "./opening-source";

export const chessDbEndpoint = "https://www.chessdb.cn/cdb.php";
const moveSchema = z.object({
  uci: z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/),
  san: z.string().min(1),
  score: z.union([z.number().int(), z.literal("??")]),
  rank: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  note: z.string(),
  winrate: z.string().optional(),
  drawrate: z.string().optional(),
  lossrate: z.string().optional(),
});
const responseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ok"),
    moves: z.array(moveSchema),
    ply: z.number().int().optional(),
  }),
  z.object({
    status: z.enum(["unknown", "checkmate", "stalemate", "invalid board"]),
  }),
]);
const throttledSchema = z.object({ status: z.literal("rate limit exceeded") });

function parseResponse(input: unknown): EvaluationPosition {
  const response = responseSchema.parse(input);
  if (response.status === "invalid board")
    throw new Error("ChessDB: invalid board");
  const moves = response.status === "ok" ? response.moves : [];
  return { status: response.status, moves };
}

export class ChessDbClient
  extends CachedPositionClient<EvaluationPosition>
  implements OpeningSource<EvaluationPosition>
{
  readonly endpoint = chessDbEndpoint;
  readonly statsKind = "evaluation";

  constructor(options: PositionClientOptions) {
    super(options, {
      name: "chessdb",
      label: "ChessDB",
      parse: parseResponse,
      throttled: (data) => throttledSchema.safeParse(data).success,
      redirect: "error",
    });
  }

  getPosition(fen: string) {
    const url = new URL(this.endpoint);
    url.search = new URLSearchParams({
      action: "queryall",
      board: fen,
      json: "1",
    }).toString();
    return this.fetchPosition(url);
  }
}
