import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { fenFromEpd, normalizeEpd } from "./epd";

function after(...moves: string[]): string {
  const chess = new Chess();
  for (const move of moves) chess.move(move);
  return normalizeEpd(chess.fen());
}

describe("EPD identity", () => {
  it("merges transpositions", () => {
    expect(after("d4", "d5", "Bf4", "Nf6", "e3")).toBe(
      after("d4", "Nf6", "Bf4", "d5", "e3"),
    );
  });

  it.each([
    ["4k3/8/8/3p4/8/8/8/4K3 w - d6 0 2", "-"],
    ["4r1k1/8/8/3pP3/8/8/8/4K3 w - d6 0 2", "-"],
    ["4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2", "d6"],
  ])("normalizes the en passant field of %s to %s", (fen, square) => {
    expect(normalizeEpd(fen).split(" ").at(-1)).toBe(square);
  });

  it("keeps castling rights and side to move distinct", () => {
    const fen = new Chess().fen();
    expect(normalizeEpd(fen)).not.toBe(normalizeEpd(fen.replace("KQkq", "-")));
    expect(normalizeEpd(fen)).not.toBe(normalizeEpd(fen.replace(" w ", " b ")));
  });

  it("round-trips an EPD-derived FEN", () => {
    const epd = after("d4", "Nf6", "Bf4");
    expect(normalizeEpd(fenFromEpd(epd, 3))).toBe(epd);
  });
});
