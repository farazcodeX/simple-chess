import { Chess } from "chess.js";

export function normalizeEpd(fen: string): string {
  const chess = new Chess(fen);
  // chess.js emits the en passant square only if a legal capture exists.
  return chess.fen().split(" ").slice(0, 4).join(" ");
}

export function fenFromEpd(epd: string, ply = 0): string {
  return `${epd} 0 ${Math.floor(ply / 2) + 1}`;
}
