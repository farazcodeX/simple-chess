import { z } from "zod";
import { readJson } from "../lib/files";
import { gameCount, shareSchema } from "../lib/graph-types";
import { printValidationReport, validateGraph } from "../lib/validate-graph";

const reportSchema = z.object({
  generatedAt: z.iso.datetime(),
  deviations: z.array(
    z.object({
      epd: z.string(),
      ply: gameCount,
      popularSan: z.string(),
      chosenSan: z.string(),
      share: shareSchema,
    }),
  ),
});

async function validate() {
  const graph = validateGraph(await readJson("data/london-white.json"));
  const report = await readJson("data/cache/seed-report.json").then(
    (input) => reportSchema.parse(input),
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    },
  );
  printValidationReport(
    graph,
    report?.generatedAt === graph.meta.generatedAt
      ? report.deviations
      : undefined,
  );
}

validate().catch((error: unknown) => {
  console.error(
    `Validation failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
