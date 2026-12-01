export interface GameCounts {
  white: number;
  draws: number;
  black: number;
}

export interface GamePosition extends GameCounts {
  moves: (GameCounts & { san: string })[];
}

export interface OpeningSource<Position = GamePosition> {
  readonly endpoint: string;
  readonly statsKind: Position extends EvaluationPosition
    ? "evaluation"
    : "games";
  getPosition(fen: string): Promise<Position>;
}

export class RequestLimitReached extends Error {
  constructor() {
    super("Opening source request limit reached");
  }
}

export interface EvaluationPosition {
  status: "ok" | "unknown" | "checkmate" | "stalemate";
  moves: { uci: string; san: string; score: number | "??" }[];
}
