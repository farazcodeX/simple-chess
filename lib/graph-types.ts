import { z } from "zod";

export const gameCount = z.number().int().nonnegative();
export const shareSchema = z.number().min(0).max(1);
export const ratingSchema = z.union([
  z.literal(0),
  z.literal(1000),
  z.literal(1200),
  z.literal(1400),
  z.literal(1600),
  z.literal(1800),
  z.literal(2000),
  z.literal(2200),
  z.literal(2500),
]);
export const speedSchema = z.enum([
  "ultraBullet",
  "bullet",
  "blitz",
  "rapid",
  "classical",
  "correspondence",
]);

export const chessDbDefaults = { replyMargin: 30, whitelistTolerance: 15 };
export const londonConfigSchema = z.strictObject({
  source: z.enum(["lichess", "chessdb"]).optional(),
  chessdb: z
    .strictObject({
      replyMargin: gameCount.optional(),
      whitelistTolerance: gameCount.optional(),
    })
    .optional(),
  ratings: z.array(ratingSchema).nonempty(),
  speeds: z.array(speedSchema).nonempty(),
  minShare: shareSchema,
  minGames: z.number().int().positive(),
  maxRepliesPerNode: z.number().int().positive(),
  maxPly: gameCount,
  maxPositions: z.number().int().positive(),
  whitelistSan: z.array(z.string().min(1)).nonempty(),
  recaptureRule: z.boolean(),
});

export const overridesSchema = z.record(z.string().min(1), z.string().min(1));
export const openingSchema = z.strictObject({
  eco: z.string().regex(/^[A-E][0-9]{2}$/),
  name: z.string().min(1),
});
export const moveSchema = z.strictObject({
  uci: z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/),
  san: z.string().min(1),
  to: z.string().min(1),
  games: gameCount,
  share: shareSchema,
  white: gameCount,
  draws: gameCount,
  black: gameCount,
  role: z.enum(["main", "alt", "reply"]),
  why: z.literal(""),
  evalCp: z.number().int().optional(),
});
export const positionSchema = z.strictObject({
  fen: z.string().min(1),
  ply: gameCount,
  turn: z.enum(["w", "b"]),
  opening: openingSchema.nullable(),
  games: gameCount,
  status: z.enum(["ok", "needs_review"]),
  note: z.literal(""),
  moves: z.array(moveSchema),
});
export const graphSchema = z.strictObject({
  schemaVersion: z.literal(1),
  meta: z.strictObject({
    name: z.string().min(1),
    rootEpd: z.string().min(1),
    generatedAt: z.iso.datetime(),
    source: z.url(),
    statsKind: z.enum(["games", "evaluation"]).optional(),
    params: londonConfigSchema,
    counts: z.strictObject({
      positions: gameCount,
      moves: gameCount,
      needsReview: gameCount,
      deepestPly: gameCount,
    }),
    truncated: z.boolean().optional(),
  }),
  positions: z.record(z.string().min(1), positionSchema),
});

export type LondonConfig = z.infer<typeof londonConfigSchema>;
export type Opening = z.infer<typeof openingSchema>;
export type GraphMove = z.infer<typeof moveSchema>;
export type GraphPosition = z.infer<typeof positionSchema>;
export type Graph = z.infer<typeof graphSchema>;
