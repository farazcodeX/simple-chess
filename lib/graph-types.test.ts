import { expect, it } from "vitest";
import { londonConfigSchema, moveSchema, overridesSchema } from "./graph-types";

it("rejects out-of-range shares and unconventional UCI", () => {
  const move = {
    san: "O-O",
    uci: "e1g1",
    to: "child",
    role: "main",
    why: "",
    games: 5,
    share: 0.5,
    white: 2,
    draws: 1,
    black: 2,
  };
  expect(moveSchema.parse(move)).toEqual(move);
  expect(moveSchema.safeParse({ ...move, share: 1.01 }).success).toBe(false);
  expect(moveSchema.safeParse({ ...move, uci: "O-O" }).success).toBe(false);
});

it("checks configuration bounds and requires SAN in overrides", () => {
  const config = {
    ratings: [2000, 2200, 2500],
    speeds: ["blitz"],
    minShare: 0.03,
    minGames: 50,
    maxRepliesPerNode: 6,
    maxPly: 20,
    maxPositions: 5000,
    whitelistSan: ["d4"],
    recaptureRule: true,
  };
  expect(londonConfigSchema.parse(config)).toEqual(config);
  expect(
    londonConfigSchema.safeParse({ ...config, ratings: [2100] }).success,
  ).toBe(false);
  expect(
    londonConfigSchema.safeParse({ ...config, maxPositions: 0 }).success,
  ).toBe(false);
  expect(overridesSchema.safeParse({ key: "" }).success).toBe(false);
});
