import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Chess } from "chess.js";
import { expect, it, vi } from "vitest";
import { fenFromEpd, normalizeEpd } from "../lib/epd";
import { readJson, writeJsonAtomic } from "../lib/files";
import { graphSchema, londonConfigSchema } from "../lib/graph-types";
import { ExplorerClient } from "../lib/lichess-explorer";

const exec = promisify(execFile);

it("runs the seed and validator CLI from a fixture cache and reproduces the JSON offline", async () => {
  const temp = await mkdtemp(join(tmpdir(), "co-pipeline-"));
  const file = join(temp, "data/london-white.json");
  const run = (script: string, ...args: string[]) =>
    exec(
      process.execPath,
      [
        resolve("node_modules/tsx/dist/cli.mjs"),
        resolve("scripts", script),
        ...args,
      ],
      { cwd: temp },
    );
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

    const dryRun = await run("seed.ts", "--max-requests", "1");
    expect(dryRun.stdout).toContain("Dry run complete");
    await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
    const first = await run("seed.ts", "--resume");
    expect(first.stdout).toContain("requests: 0");
    expect(first.stdout).toContain("cacheHits: 2");
    const text = await readFile(file, "utf8");
    const date = graphSchema.parse(JSON.parse(text)).meta.generatedAt;

    const second = await run("seed.ts", "--offline");
    expect(second.stdout).toContain("cacheHits: 2");
    const offline = await readFile(file, "utf8");
    const offlineDate = graphSchema.parse(JSON.parse(offline)).meta.generatedAt;
    expect(offline.replace(offlineDate, date)).toBe(text);

    const validated = await run("validate.ts");
    expect(validated.stdout).toContain("Validated 2 positions and 1 moves");
    expect(validated.stdout).toContain("Nodes per ply");
    expect(validated.stdout).toContain("Top 10 deviation candidates");
    await rm(file);
    await expect(run("validate.ts")).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("ENOENT"),
    });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 30_000);
