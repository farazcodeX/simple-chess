import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Chess } from "chess.js";
import { normalizeEpd } from "./epd";
import { openingSchema, type Opening } from "./graph-types";

export function addOpeningRows(
  text: string,
  openings: Map<string, Opening>,
): void {
  const [header, ...rows] = text.trimEnd().split(/\r?\n/);
  const fields = header.split("\t");
  const column = (key: string) => fields.indexOf(key);
  if (["eco", "name", "pgn"].some((key) => column(key) < 0)) {
    throw new Error("Opening TSV must contain eco, name, and pgn columns");
  }

  for (const [index, row] of rows.entries()) {
    if (!row.trim()) continue;
    try {
      const values = row.split("\t");
      const opening = openingSchema.parse({
        eco: values[column("eco")],
        name: values[column("name")],
      });
      const chess = new Chess();
      const epd = values[column("epd")]?.trim();
      if (!epd) chess.loadPgn(values[column("pgn")], { strict: true });
      const key = epd ? normalizeEpd(epd) : normalizeEpd(chess.fen());
      if (!openings.has(key)) openings.set(key, opening);
    } catch (error) {
      throw new Error(`Invalid opening TSV row ${index + 2}`, { cause: error });
    }
  }
}

export async function loadOpenings(
  directory: string,
): Promise<Map<string, Opening>> {
  const openings = new Map<string, Opening>();
  for (const letter of "abcde") {
    const file = join(directory, letter + ".tsv");
    try {
      addOpeningRows(await readFile(file, "utf8"), openings);
    } catch (error) {
      throw new Error(`Cannot load ${file}: ${String(error)}`, {
        cause: error,
      });
    }
  }
  return openings;
}
