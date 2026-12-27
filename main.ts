/*
 * BotArena — submission entry point (Node 22, no dependencies).
 *
 * Copies the deliverables next to this file into /output:
 *   game/         the static browser app (open game/index.html, no build)
 *   screenshots/  arena / replay / leaderboard / version-comparison shots
 *   dossier.json  project metadata
 *
 * Usage:  node main.ts [outputDir]
 * The output directory defaults to /output; an explicit argument (or the
 * OUTPUT_DIR environment variable) overrides it, which is how the test
 * run verifies this script without touching the real /output.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here: string = dirname(fileURLToPath(import.meta.url));
const outputDir: string = resolve(
  process.argv[2] ?? process.env.OUTPUT_DIR ?? "/output"
);

const deliverables: string[] = ["game", "screenshots", "dossier.json"];

function listFiles(dir: string, prefix: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...listFiles(full, prefix + entry + "/"));
    } else {
      out.push(prefix + entry + " (" + statSync(full).size + " bytes)");
    }
  }
  return out;
}

for (const name of deliverables) {
  const source = join(here, name);
  if (!existsSync(source)) {
    throw new Error("missing deliverable next to main.ts: " + name);
  }
}
if (!existsSync(join(here, "game", "index.html"))) {
  throw new Error("game/index.html is missing — the app entry point must exist");
}

mkdirSync(outputDir, { recursive: true });
for (const name of deliverables) {
  cpSync(join(here, name), join(outputDir, name), { recursive: true });
}

console.log("BotArena deliverables written to " + outputDir + ":");
for (const name of deliverables) {
  const target = join(outputDir, name);
  if (statSync(target).isDirectory()) {
    for (const file of listFiles(target, name + "/")) console.log("  " + file);
  } else {
    console.log("  " + name + " (" + statSync(target).size + " bytes)");
  }
}
