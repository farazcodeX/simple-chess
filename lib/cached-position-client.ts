import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { EnvHttpProxyAgent, fetch as proxyFetch } from "undici";
import { readJson, writeJsonAtomic } from "./files";
import { RequestLimitReached } from "./opening-source";

type Fetch = (
  url: URL,
  init: {
    headers: Record<string, string>;
    signal: AbortSignal;
    redirect?: RequestRedirect;
  },
) => Promise<Pick<Response, "status" | "ok" | "json" | "text">>;

export interface PositionClientOptions {
  cacheDir: string;
  offline?: boolean;
  maxRequests?: number;
  fetch?: Fetch;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
  onRequest?: (count: number) => void;
}

interface Provider<T> {
  name: "lichess" | "chessdb";
  label: string;
  parse(input: unknown): T;
  headers?(): Record<string, string>;
  httpError?(status: number, body: string): string;
  throttled?(input: unknown): boolean;
  redirect?: RequestRedirect;
}

export class CachedPositionClient<T> {
  private queue = Promise.resolve();
  private lastRequest = Number.NEGATIVE_INFINITY;
  private readonly fetch: Fetch;
  private readonly pause: NonNullable<PositionClientOptions["sleep"]>;
  private readonly now: () => number;
  private readonly dispatcher?: EnvHttpProxyAgent;
  private requests = 0;
  private cacheHits = 0;

  constructor(
    private readonly options: PositionClientOptions,
    private readonly provider: Provider<T>,
  ) {
    if (!options.fetch && !options.offline) {
      this.dispatcher = new EnvHttpProxyAgent();
    }
    const dispatcher = this.dispatcher;
    this.fetch =
      options.fetch ??
      ((url, init) => proxyFetch(url, { ...init, dispatcher }));
    this.pause = options.sleep ?? sleep;
    this.now = options.now ?? (() => performance.now());
  }

  get stats() {
    return { requests: this.requests, cacheHits: this.cacheHits };
  }

  async close() {
    await this.queue;
    await this.dispatcher?.close();
  }

  protected fetchPosition(url: URL): Promise<T> {
    const work = this.queue.then(() => this.load(url));
    this.queue = work.then(
      () => undefined,
      () => undefined,
    );
    return work;
  }

  private async load(url: URL): Promise<T> {
    const hash = createHash("sha256").update(url.href).digest("hex");
    const { name, label, parse } = this.provider;
    const path = join(this.options.cacheDir, `${name}-${hash}.json`);
    const paths =
      name === "lichess"
        ? [path, join(this.options.cacheDir, hash + ".json")]
        : [path];
    for (const candidate of paths) {
      try {
        const result = parse(await readJson(candidate));
        this.cacheHits++;
        return result;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw new Error(
            `Invalid or unreadable ${label} cache entry: ${candidate}`,
            { cause: error },
          );
        }
      }
    }

    if (this.options.offline)
      throw new Error(`Offline ${label} cache miss: ${url.href}`);
    const data = await this.request(url);
    await mkdir(this.options.cacheDir, { recursive: true });
    await writeJsonAtomic(path, data);
    return data;
  }

  private async request(url: URL): Promise<T> {
    const { maxRequests = Infinity, onRequest } = this.options;
    const { label, parse, throttled, redirect } = this.provider;
    const headers = {
      Accept: "application/json",
      ...this.provider.headers?.(),
    };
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
          headers,
          redirect,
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
              ? `${label} HTTP ${response.status} after four transient failures`
              : `${label} network request failed after four transient failures`,
          );
        }
        nextDelay = 1000 * 2 ** (transientFailures - 1);
        continue;
      }

      if (response.ok) {
        const data = await response.json();
        if (!throttled?.(data)) return parse(data);
        if (rateRetries++ >= 3)
          throw new Error(`${label}: rate limit exceeded`);
        nextDelay = 60_000;
        continue;
      }

      const body = await response.text().catch(() => "");
      if (response.status === 429 && rateRetries++ < 3) {
        nextDelay = 60_000;
        continue;
      }
      const message =
        this.provider.httpError?.(response.status, body) ??
        `${label} HTTP ${response.status}: ${body.replace(/\s+/g, " ").slice(0, 250)}`;
      throw new Error(message);
    }
  }
}
