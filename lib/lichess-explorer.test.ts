import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ExplorerClient, explorerUrl } from "./lichess-explorer";
import { RequestLimitReached } from "./opening-source";

const filters = { ratings: [2500] as [2500], speeds: ["blitz"] as ["blitz"] };
const stats = { white: 100, draws: 20, black: 100, moves: [] };
let cacheDir: string;
let clock: number;
const success = () => Response.json(stats);
const sleep = vi.fn(async (ms: number) => {
  clock += ms;
});
const makeClient = (
  fetch: typeof globalThis.fetch,
  token = "test-token",
  maxRequests?: number,
) =>
  new ExplorerClient({
    cacheDir,
    token,
    fetch,
    now: () => clock,
    sleep,
    maxRequests,
  });

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "co-explorer-"));
  clock = 0;
  sleep.mockClear();
});
afterEach(() => rm(cacheDir, { recursive: true, force: true }));

it("waits 60 seconds before retrying HTTP 429", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response("", { status: 429 }))
    .mockImplementation(success);
  expect(await makeClient(fetch).getPosition("fen", filters)).toEqual(stats);
  expect(sleep).toHaveBeenCalledWith(60_000);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("stops immediately on HTTP 401", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response("", { status: 401 }));
  await expect(makeClient(fetch).getPosition("fen", filters)).rejects.toThrow(
    "HTTP 401",
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("caches responses atomically and reuses them across tokens and offline", async () => {
  const fetch = vi.fn().mockImplementation(success);
  await makeClient(fetch, "first").getPosition("fen", filters);
  expect(await makeClient(fetch, "second").getPosition("fen", filters)).toEqual(
    stats,
  );
  const offline = new ExplorerClient({ cacheDir, offline: true, fetch });
  expect(await offline.getPosition("fen", filters)).toEqual(stats);
  await expect(offline.getPosition("different", filters)).rejects.toThrow(
    "cache miss",
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("spaces concurrent requests and enforces the request cap", async () => {
  const fetch = vi.fn().mockImplementation(success);
  const client = makeClient(fetch, "test-token", 2);
  await Promise.all([
    client.getPosition("first", filters),
    client.getPosition("second", filters),
  ]);
  await expect(client.getPosition("third", filters)).rejects.toBeInstanceOf(
    RequestLimitReached,
  );
  expect(sleep.mock.calls).toEqual([[1200]]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("limits transient failures to four attempts with exponential backoff", async () => {
  const fetch = vi.fn().mockRejectedValue(new Error("request details"));
  await expect(makeClient(fetch).getPosition("fen", filters)).rejects.toThrow(
    "four transient failures",
  );
  expect(sleep.mock.calls).toEqual([[1200], [2000], [4000]]);
  expect(fetch).toHaveBeenCalledTimes(4);
});

it("redacts the token from rejection excerpts", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response("Bearer test-token", { status: 403 }));
  await expect(makeClient(fetch).getPosition("fen", filters)).rejects.toThrow(
    "HTTP 403: Bearer [redacted]",
  );
});

it("continues to read legacy Lichess URL-hash cache entries offline", async () => {
  const key = createHash("sha256")
    .update(explorerUrl("fen", filters).href)
    .digest("hex");
  await writeFile(join(cacheDir, key + ".json"), JSON.stringify(stats));
  await expect(
    new ExplorerClient({ cacheDir, offline: true }).getPosition("fen", filters),
  ).resolves.toEqual(stats);
});
