import { Chess } from "chess.js";
import { expect, it } from "vitest";
import { normalizeEpd } from "./epd";
import { addOpeningRows, loadOpenings } from "./openings";
import type { Opening } from "./graph-types";

it("replays PGN, accepts supplied EPD, and prefers the first exact label", () => {
  const chess = new Chess();
  chess.move("d4");
  const epd = normalizeEpd(chess.fen());
  const openings = new Map<string, Opening>();
  addOpeningRows("eco\tname\tpgn\nA40\tFirst\t1. d4", openings);
  addOpeningRows(`eco\tname\tpgn\tepd\nA40\tSecond\t\t${epd}`, openings);
  expect(openings.get(epd)).toEqual({ eco: "A40", name: "First" });
  expect(() =>
    addOpeningRows("eco\tname\tpgn\nB00\tBad\t1. b8", openings),
  ).toThrow("row 2");
});

it("loads the complete pinned opening corpus", async () => {
  const chess = new Chess();
  for (const move of ["d4", "d5", "Bf4"]) chess.move(move);
  const openings = await loadOpenings("data/openings");
  expect(openings.size).toBeGreaterThan(3000);
  expect(openings.get(normalizeEpd(chess.fen()))?.name).toContain("London");
});
