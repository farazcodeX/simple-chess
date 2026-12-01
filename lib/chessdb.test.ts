import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Chess } from "chess.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChessDbClient, chessDbEndpoint } from "./chessdb";
import { ExplorerClient } from "./lichess-explorer";
import { RequestLimitReached } from "./opening-source";

const fen = new Chess().fen();
const move = { uci: "d2d4", san: "d4", score: 19, rank: 2, note: "! (10-02)" };
const unknown = { status: "unknown" };
let cacheDir: string;

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), "co-chessdb-"));
});
afterEach(() => rm(cacheDir, { recursive: true, force: true }));

it("parses scored, unscored and tablebase moves without credentials", async () => {
  const moves = [
    { ...move, winrate: "3.77", drawrate: "95.39", lossrate: "0.84" },
    { uci: "e2e4", san: "e4", score: "??", rank: 0, note: "? (??-??)" },
    { uci: "e2e3", san: "e3", score: -24999, rank: 0, note: "? (L-0001)" },
  ];
  const fetch = vi.fn(async (_url: URL, init: RequestInit) => {
    expect(init.headers).toEqual({ Accept: "application/json" });
    expect(init.redirect).toBe("error");
    return Response.json({ status: "ok", ply: 0, moves });
  });
  const result = await new ChessDbClient({ cacheDir, fetch }).getPosition(fen);
  expect(result).toEqual({ status: "ok", moves });
  const [url] = fetch.mock.calls[0];
  expect(url.toString().startsWith(chessDbEndpoint)).toBe(true);
  expect(Object.fromEntries(url.searchParams)).toEqual({
    action: "queryall",
    board: fen,
    json: "1",
  });
  expect(
    await new ChessDbClient({ cacheDir, fetch, offline: true }).getPosition(
      fen,
    ),
  ).toEqual(result);
  expect(fetch).toHaveBeenCalledOnce();
});

it.each(["unknown", "checkmate", "stalemate"])(
  "caches %s as a leaf",
  async (status) => {
    const fetch = vi.fn(async () => Response.json({ status }));
    const result = await new ChessDbClient({ cacheDir, fetch }).getPosition(
      fen,
    );
    expect(result).toEqual({ status, moves: [] });
    expect(
      await new ChessDbClient({ cacheDir, offline: true }).getPosition(fen),
    ).toEqual(result);
    expect(fetch).toHaveBeenCalledOnce();
  },
);

it.each([
  [{ status: "invalid board" }, "invalid board"],
  [{ status: "ok", moves: [{ ...move, score: "19" }] }, "score"],
])(
  "rejects malformed or invalid replies without caching them",
  async (body, error) => {
    const fetch = vi.fn(async () => Response.json(body));
    await expect(
      new ChessDbClient({ cacheDir, fetch }).getPosition(fen),
    ).rejects.toThrow(error);
    expect(await readdir(cacheDir)).toEqual([]);
  },
);

it("retries status 429 and the JSON throttle status and enforces a shared retry bound", async () => {
  let clock = 0;
  const sleep = vi.fn(async (ms: number) => {
    clock += ms;
  });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response("", { status: 429 }))
    .mockImplementation(async () =>
      Response.json({ status: "rate limit exceeded" }),
    );
  const client = new ChessDbClient({
    cacheDir,
    fetch,
    sleep,
    now: () => clock,
  });
  await expect(client.getPosition(fen)).rejects.toThrow("rate limit exceeded");
  expect(sleep.mock.calls).toEqual([[60_000], [60_000], [60_000]]);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(await readdir(cacheDir)).toEqual([]);
});

it("spaces requests and limits the smoke run to 20 network attempts", async () => {
  let clock = 0;
  const sleep = vi.fn(async (ms: number) => {
    clock += ms;
  });
  const fetch = vi.fn(async () => Response.json(unknown));
  const client = new ChessDbClient({
    cacheDir,
    fetch,
    sleep,
    now: () => clock,
    maxRequests: 20,
  });
  const outcomes = await Promise.allSettled(
    Array.from({ length: 21 }, (_, i) => client.getPosition(`${fen} ${i}`)),
  );
  expect(
    outcomes.slice(0, 20).every((outcome) => outcome.status === "fulfilled"),
  ).toBe(true);
  expect(outcomes[20]).toEqual({
    status: "rejected",
    reason: expect.any(RequestLimitReached),
  });
  expect(sleep.mock.calls).toEqual(Array.from({ length: 19 }, () => [1200]));
  expect(fetch).toHaveBeenCalledTimes(20);
});

it("never loads another source's cache or a pre-namespace entry for ChessDB", async () => {
  const url = new URL(chessDbEndpoint);
  url.search = new URLSearchParams({
    action: "queryall",
    board: fen,
    json: "1",
  }).toString();
  const hash = createHash("sha256").update(url.href).digest("hex");
  await writeFile(join(cacheDir, `${hash}.json`), JSON.stringify(unknown));
  await writeFile(
    join(cacheDir, `lichess-${hash}.json`),
    JSON.stringify(unknown),
  );
  await expect(
    new ChessDbClient({ cacheDir, offline: true }).getPosition(fen),
  ).rejects.toThrow("cache miss");
  await new ChessDbClient({
    cacheDir,
    fetch: async () => Response.json(unknown),
  }).getPosition(fen);
  expect(await readdir(cacheDir)).toContain(`chessdb-${hash}.json`);
  await expect(
    new ExplorerClient({ cacheDir, offline: true }).getPosition(fen, {
      ratings: [2500],
      speeds: ["blitz"],
    }),
  ).rejects.toThrow("cache miss");
});
