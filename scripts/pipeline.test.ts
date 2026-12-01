import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Chess } from "chess.js";
import { expect, it, vi } from "vitest";
import { ChessDbClient } from "../lib/chessdb";
import { fenFromEpd, normalizeEpd } from "../lib/epd";
import { readJson, writeJsonAtomic } from "../lib/files";
import { graphSchema, londonConfigSchema } from "../lib/graph-types";
import { ExplorerClient } from "../lib/lichess-explorer";

const exec = promisify(execFile);
const run = (temp: string, script: string, ...args: string[]) =>
  exec(
    process.execPath,
    [
      resolve("node_modules/tsx/dist/cli.mjs"),
      resolve("scripts", script),
      ...args,
    ],
    {
      cwd: temp,
      env: {
        ...process.env,
        // A cache regression should fail locally instead of contacting a provider.
        HTTPS_PROXY: "http://127.0.0.1:1",
        https_proxy: "http://127.0.0.1:1",
        NO_PROXY: "",
        no_proxy: "",
      },
    },
  );

it("runs the seed and validator CLI from a fixture cache and reproduces the JSON offline", async () => {
  const temp = await mkdtemp(join(tmpdir(), "co-pipeline-"));
  const file = join(temp, "data/london-white.json");

  try {
    await cp("data/config", join(temp, "data/config"), { recursive: true });
    await cp("data/openings", join(temp, "data/openings"), { recursive: true });
    const configPath = join(temp, "data/config/london-config.json");
    const config = londonConfigSchema.parse(await readJson(configPath));
    delete config.source;
    delete config.chessdb;
    await writeJsonAtomic(configPath, config);
    const chess = new Chess();
    const root = fenFromEpd(normalizeEpd(chess.fen()));
    chess.move("d4");
    const child = fenFromEpd(normalizeEpd(chess.fen()), 1);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          white: 100,
          draws: 0,
          black: 0,
          moves: [{ san: "d4", white: 100, draws: 0, black: 0 }],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ white: 5, draws: 0, black: 0, moves: [] }),
      );
    const client = new ExplorerClient({
      cacheDir: join(temp, "data/cache"),
      fetch,
      token: "fixture",
      sleep: async () => {},
    });
    await client.getPosition(root, config);
    await client.getPosition(child, config);
    await client.close();
    expect(fetch).toHaveBeenCalledTimes(2);

    const dryRun = await run(temp, "seed.ts", "--max-requests", "1");
    expect(dryRun.stdout).toContain("Dry run complete");
    await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
    const first = await run(temp, "seed.ts", "--resume");
    expect(first.stdout).toContain("requests: 0");
    expect(first.stdout).toContain("cacheHits: 2");
    const text = await readFile(file, "utf8");
    const date = graphSchema.parse(JSON.parse(text)).meta.generatedAt;

    const second = await run(temp, "seed.ts", "--offline");
    expect(second.stdout).toContain("cacheHits: 2");
    const offline = await readFile(file, "utf8");
    const offlineDate = graphSchema.parse(JSON.parse(offline)).meta.generatedAt;
    expect(offline.replace(offlineDate, date)).toBe(text);

    const validated = await run(temp, "validate.ts");
    expect(validated.stdout).toContain("Validated 2 positions and 1 moves");
    expect(validated.stdout).toContain("Nodes per ply");
    expect(validated.stdout).toContain("Top 10 deviation candidates");
    await rm(file);
    await expect(run(temp, "validate.ts")).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("ENOENT"),
    });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 30_000);

it("generates and verifies evaluation data through the seed CLI", async () => {
  const temp = await mkdtemp(join(tmpdir(), "co-pipeline-chessdb-"));
  const file = join(temp, "data/london-white.json");
  try {
    await cp("data/config", join(temp, "data/config"), { recursive: true });
    await cp("data/openings", join(temp, "data/openings"), { recursive: true });
    const chess = new Chess();
    const root = fenFromEpd(normalizeEpd(chess.fen()));
    chess.move("d4");
    const child = fenFromEpd(normalizeEpd(chess.fen()), 1);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          status: "ok",
          moves: [
            { uci: "d2d4", san: "d4", score: 19, rank: 2, note: "! (10-02)" },
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ status: "unknown" }));
    const cacheDir = join(temp, "data/cache");
    const fixture = new ChessDbClient({
      cacheDir,
      fetch,
      sleep: async () => {},
    });
    await fixture.getPosition(root);
    await fixture.getPosition(child);
    await fixture.close();

    const smoke = await run(temp, "seed.ts", "--max-requests", "20");
    expect(smoke.stdout).toContain("unknownLeavesByPly: { '1': 1 }");
    expect(smoke.stdout).toContain("Dry run complete");
    await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });

    const seeded = await run(temp, "seed.ts");
    expect(seeded.stdout).toContain("cacheHits: 2");
    const original = await readFile(file, "utf8");
    const graph = graphSchema.parse(JSON.parse(original));
    expect(graph.meta.statsKind).toBe("evaluation");
    expect(graph.positions[normalizeEpd(root)].moves[0].evalCp).toBe(19);
    const report = join(cacheDir, "seed-report.json");
    const originalReport = await readFile(report, "utf8");

    expect((await run(temp, "seed.ts", "--verify")).stdout).toContain(
      "Graph bytes match apart from meta.generatedAt",
    );
    expect(await readFile(file, "utf8")).toBe(original);
    expect(await readFile(report, "utf8")).toBe(originalReport);
    expect((await run(temp, "validate.ts")).stdout).toContain(
      "Popularity deviations unavailable for evaluation data",
    );

    await writeFile(file, original + "\n");
    await expect(run(temp, "seed.ts", "--verify")).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("Offline graph differs"),
    });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 30_000);
