import { z } from "zod";
import {
  CachedPositionClient,
  type PositionClientOptions,
} from "./cached-position-client";
import { gameCount, type LondonConfig } from "./graph-types";

import { type OpeningSource } from "./opening-source";

export const explorerEndpoint = "https://explorer.lichess.org/lichess";
const totals = { white: gameCount, draws: gameCount, black: gameCount };
const explorerPosition = z.object({
  ...totals,
  moves: z.array(z.object({ ...totals, san: z.string().min(1) })),
});

export type ExplorerPosition = z.infer<typeof explorerPosition>;
type Filters = Pick<LondonConfig, "ratings" | "speeds">;
export function explorerUrl(fen: string, filters: Filters): URL {
  const url = new URL(explorerEndpoint);
  url.search = new URLSearchParams({
    variant: "standard",
    fen,
    speeds: filters.speeds.join(","),
    ratings: filters.ratings.join(","),
    moves: "256",
    topGames: "0",
    recentGames: "0",
  }).toString();
  return url;
}

export function lichessOpeningSource(
  client: ExplorerClient,
  filters: Filters,
): OpeningSource {
  return {
    endpoint: explorerEndpoint,
    statsKind: "games",
    getPosition: (fen) => client.getPosition(fen, filters),
  };
}

export class ExplorerClient extends CachedPositionClient<ExplorerPosition> {
  constructor({
    token,
    ...options
  }: PositionClientOptions & { token?: string }) {
    super(options, {
      name: "lichess",
      label: "Explorer",
      parse: (data) => explorerPosition.parse(data),
      headers() {
        if (!token)
          throw new Error(
            "Missing LICHESS_TOKEN in .env.local. See README.md.",
          );
        return { Authorization: `Bearer ${token}` };
      },
      httpError(status, body) {
        if (status === 401)
          return "Explorer HTTP 401: check LICHESS_TOKEN in .env.local.";
        const excerpt = (token ? body.replaceAll(token, "[redacted]") : body)
          .replace(/\s+/g, " ")
          .slice(0, 250);
        return `Explorer HTTP ${status}: ${excerpt}`;
      },
    });
  }

  getPosition(fen: string, filters: Filters): Promise<ExplorerPosition> {
    return this.fetchPosition(explorerUrl(fen, filters));
  }
}
