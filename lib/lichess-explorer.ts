import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { EnvHttpProxyAgent, fetch as proxyFetch } from "undici";
import { z } from "zod";
import { readJson, writeJsonAtomic } from "./files";
import { gameCount, type LondonConfig } from "./graph-types";

import { RequestLimitReached, type OpeningSource } from "./opening-source";

export const explorerEndpoint = "https://explorer.lichess.org/lichess";
const totals = { white: gameCount, draws: gameCount, black: gameCount };
const explorerPosition = z.object({
  ...totals,
  moves: z.array(z.object({ ...totals, san: z.string().min(1) })),
});

export type ExplorerPosition = z.infer<typeof explorerPosition>;
type Filters = Pick<LondonConfig, "ratings" | "speeds">;
type Fetch = (
  url: URL,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<Pick<Response, "status" | "ok" | "json" | "text">>;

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
    getPosition: (fen) => client.getPosition(fen, filters),
  };
}

interface Options {
  cacheDir: string;
  token?: string;
  offline?: boolean;
  maxRequests?: number;
  fetch?: Fetch;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
  onRequest?: (count: number) => void;
}

export class ExplorerClient {
  private queue = Promise.resolve();
  private lastRequest = Number.NEGATIVE_INFINITY;
  private readonly fetch: Fetch;
  private readonly pause: NonNullable<Options["sleep"]>;
  private readonly now: () => number;
  private readonly dispatcher?: EnvHttpProxyAgent;
  private requests = 0;
  private cacheHits = 0;

  constructor(private readonly options: Options) {
    if (!options.fetch && !options.offline) {
      this.dispatcher = new EnvHttpProxyAgent();
    }
    const dispatcher = this.dispatcher;
    this.fetch =
      options.fetch ??
      ((url, init) => proxyFetch(url, { ...init, dispatcher }));
    this.pause = options.sleep ?? sleep;
    this.now = options.now ?? Date.now;
  }

  get stats() {
    return { requests: this.requests, cacheHits: this.cacheHits };
  }

  async close() {
    await this.queue;
    await this.dispatcher?.close();
  }

  getPosition(fen: string, filters: Filters): Promise<ExplorerPosition> {
    const work = this.queue.then(() => this.load(explorerUrl(fen, filters)));
    this.queue = work.then(
      () => undefined,
      () => undefined,
    );
    return work;
  }

  private async load(url: URL): Promise<ExplorerPosition> {
    const hash = createHash("sha256").update(url.href).digest("hex");
    const path = join(this.options.cacheDir, hash + ".json");
    try {
      const result = explorerPosition.parse(await readJson(path));
      this.cacheHits++;
      return result;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new Error(`Invalid or unreadable Explorer cache entry: ${path}`, {
          cause: error,
        });
      }
    }

    if (this.options.offline)
      throw new Error(`Offline Explorer cache miss: ${url.href}`);
    const data = await this.request(url);
    await mkdir(this.options.cacheDir, { recursive: true });
    await writeJsonAtomic(path, data);
    return data;
  }

  private async request(url: URL): Promise<ExplorerPosition> {
    const { token, maxRequests = Infinity, onRequest } = this.options;
    if (!token)
      throw new Error("Missing LICHESS_TOKEN in .env.local. See README.md.");
    let rateRetries = 0;
    let transientFailures = 0;
    let nextDelay = 0;

    for (;;) {
      if (this.requests >= maxRequests) throw new RequestLimitReached();
      const delay = Math.max(nextDelay, 1200 - (this.now() - this.lastRequest));
      if (delay > 0) await this.pause(delay);
      this.lastRequest = this.now();
      this.requests++;
      onRequest?.(this.requests);
      let response: Awaited<ReturnType<Fetch>> | undefined;
      try {
        response = await this.fetch(url, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        // Transport exceptions can include request details. Report a fixed error.
      }

      if (!response || response.status >= 500) {
        if (response) await response.text().catch(() => undefined);
        if (++transientFailures >= 4) {
          throw new Error(
            response
              ? `Explorer HTTP ${response.status} after four transient failures`
              : "Explorer network request failed after four transient failures",
          );
        }
        nextDelay = 1000 * 2 ** (transientFailures - 1);
        continue;
      }

      if (response.ok) {
        return explorerPosition.parse(await response.json());
      }
      const body = await response.text().catch(() => "");
      if (response.status === 401) {
        throw new Error(
          "Explorer HTTP 401: check LICHESS_TOKEN in .env.local.",
        );
      }
      if (response.status === 429 && rateRetries++ < 3) {
        nextDelay = 60_000;
        continue;
      }
      const excerpt = body
        .replaceAll(token, "[redacted]")
        .replace(/\s+/g, " ")
        .slice(0, 250);
      throw new Error(`Explorer HTTP ${response.status}: ${excerpt}`);
    }
  }
}
