import { readFile, writeFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { command, hygiene, redact, scratch } from "./checks";
import { makeFixture } from "./mock-input";
import { auditGraph, parseGraph } from "./model";
import { auditChoices, auditLines, readCache } from "./repertoire";
import { verdict } from "./run";

it("audits the mock graph, compares scores, and counts London paths and unknown leaves", () =>
  scratch(async (directory) => {
    const { graph, file, cacheDir } = await makeFixture(directory);
    expect(parseGraph(await readFile(file, "utf8"))).toEqual(graph);
    expect(auditGraph(graph)).toMatchObject({
      issues: [],
      count: 5,
      moves: 4,
      missingEval: [],
    });
    const cache = await readCache(graph, cacheDir);
    expect(cache.missing).toBe(0);
    const choices = auditChoices(graph, {}, cache.entries);
    expect(choices.tolerance[0]).toContain(
      "chosen Bf4 (20) | best eligible Nf3 (31) | gap 11",
    );
    expect(choices.costly[0]).toContain("best e4 (65) | gap 45");
    expect(choices.scoreIssues).toEqual([]);
    const coverage = auditLines(graph, cache.entries);
    expect(coverage).toMatchObject({
      total: 2,
      bf4By5: 1,
      bf4By7: 1,
      e3Nf3By9: 0,
      leaves: { unknown: 2 },
      unknownByPly: { 2: { w: 1, b: 0 }, 3: { w: 0, b: 1 } },
    });
    expect(auditLines(graph, cache.entries).sample).toEqual(coverage.sample);
    expect((await readCache(graph, directory)).missing).toBe(5);
    const first = graph.meta.rootEpd;
    const target = graph.positions[first].moves[0].to;
    graph.positions[target].ply += 2;
    expect(auditGraph(graph).issues).toContainEqual(
      expect.stringContaining("Ply must increase by one"),
    );
  }));

it("detects duplicate JSON keys before object parsing", () => {
  expect(() =>
    parseGraph('{"positions":{"first":{},"firs\\u0074":{}}}'),
  ).toThrow("Duplicate JSON key");
});

it("keeps the first four characters of token-like findings and prioritizes blocked verdicts", () => {
  const token = "lip_" + "Z".repeat(24);
  expect(redact("value " + token)).toBe("value lip_…");
  expect(
    verdict([
      { name: "one", status: "FAIL", evidence: "" },
      { name: "two", status: "BLOCKED", evidence: "" },
    ]),
  ).toBe("PROVISIONAL");
  expect(verdict([{ name: "one", status: "PASS", evidence: "" }])).toBe(
    "READY for M1",
  );
});

it("finds redacted token-like values after they were removed from the worktree", () =>
  scratch(async (directory) => {
    const git = (...args: string[]) =>
      expect(command("git", args, directory).code).toBe(0);
    git("init", "--quiet");
    const file = directory + "/tracked.txt";
    const fake = "lip_" + "Z".repeat(24);
    await writeFile(file, "LICHESS_" + "TOKEN=" + fake + "\n");
    git("add", "tracked.txt");
    git(
      "-c",
      "user.name=QA",
      "-c",
      "user.email=qa@example.invalid",
      "commit",
      "-qm",
      "Fixture with test value",
    );
    await writeFile(file, "clean\n");
    git("add", "tracked.txt");
    git(
      "-c",
      "user.name=QA",
      "-c",
      "user.email=qa@example.invalid",
      "commit",
      "-qm",
      "Remove test value",
    );
    const [check] = hygiene(directory);
    expect(check.status).toBe("FAIL");
    expect(check.evidence).toContain("tracked.txt:1: lip_…");
    expect(check.evidence).not.toContain(fake);
  }));
