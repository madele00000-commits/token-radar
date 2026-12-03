// Token Radar — entry point (Node 22, standard library only, no network).
//
// Pipeline: load the sealed snapshot, fit the comps value model, run its blind
// validation suite and the launch-odds model, rank every eligible pre-token
// protocol with value ranges, odds and dated farm plans, then emit the gate's
// artifacts — board.json, validation.json, integrity.json, data.js, the
// dashboard and screenshots — and finally dossier.json via the vendored helper.
//
// Local run (outside the grading container):
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|dir>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { boardIssue, buildRadar, dataScript, describeBands, parseSnapshot, summarizeBoard } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

const here = fileURLToPath(new URL(".", import.meta.url));

const argv = process.argv.slice(2);
function argOf(name: string, fallback: string): string {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq !== undefined) return eq.slice(name.length + 3);
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && at + 1 < argv.length ? argv[at + 1]! : fallback;
}

const snapArg = argOf("input", "/input");
const snapshotFile = extname(snapArg) === ".json" ? snapArg : join(snapArg, "snapshot.json");
if (!existsSync(snapshotFile)) {
  console.error(`token radar: no snapshot at ${snapshotFile} — pass --input <file-or-directory>`);
  process.exit(2);
}
const outDir = argOf("output", process.env.MAKEFUN_OUTPUT_DIR ?? "/output");

const snapshot = parseSnapshot(readFileSync(snapshotFile, "utf8"));
const { board, radar, validation, integrity } = buildRadar(snapshot);

const gateProblem = boardIssue(board, snapshot);
if (gateProblem !== null) {
  console.error(`token radar: board rejected by the gate: ${gateProblem}`);
  process.exit(1);
}

const totals = summarizeBoard(board, snapshot);
const rounds = validation.holdout
  .map((r) => `split ${r.round}: median error ${r.med_ape_pct}%, ${r.within_2x_pct}% within 2x, coverage ${r.coverage_pct}%`)
  .join(" | ");
const failing = integrity.self_checks.filter((c) => !c.pass);
if (failing.length > 0) {
  console.error(`token radar: ${failing.length} self-check(s) FAIL and will show on the cover: ${failing.map((c) => c.name).join(", ")}`);
}
console.log(
  `token radar: value model ${radar.model_version} fitted on ${validation.fit.n_fit} peers ` +
    `(${validation.fit.n_priced} priced, ${integrity.cex_peers_set_aside_from_fit} exchange peers excluded): ` +
    `log value = ${validation.fit.intercept} + ${validation.fit.median_shift} + ${validation.fit.log_tvl}·log TVL + ${validation.fit.log_nch}·log(1+chains) + shrunken category offsets`,
);
console.log(`token radar: blind validation — ${rounds}; LOO median error ${validation.loo.med_ape_pct}%; 20-seed mean ${validation.rep20.med_ape_pct}%; flat benchmark LOO x${validation.flat_benchmark.loo.mult}`);
console.log(`token radar: launch odds — logistic Brier ${validation.odds.hash_half.logistic_brier} vs peer-share ${validation.odds.hash_half.peer_brier} vs base ${validation.odds.hash_half.base_brier}`);
console.log(`token radar: board — ${board.length} rows, $${totals.total_implied_value_usd.toLocaleString("en-US")} total implied value, median $${totals.median_implied_value_usd.toLocaleString("en-US")}, ${totals.watchlist_rows} watchlist rows, top category ${totals.top_category ?? "none"}`);
console.log(`token radar: bands — ${describeBands(board)}`);
console.log(`token radar: self-checks — ${integrity.self_checks.map((c) => `${c.name} ${c.pass ? "PASS" : "FAIL"}`).join("; ")}`);
console.log(`token radar: lanes — ${integrity.lanes.map((l) => `${l.id}=${l.count}`).join(", ")}`);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "board.json"), JSON.stringify({ rows: board }) + "\n");
writeFileSync(join(outDir, "validation.json"), JSON.stringify(validation, null, 2) + "\n");
writeFileSync(join(outDir, "integrity.json"), JSON.stringify(integrity, null, 2) + "\n");
writeFileSync(join(outDir, "data.js"), dataScript(radar));

function copyTree(src: string, dest: string): string[] {
  if (!existsSync(src)) return [];
  mkdirSync(dest, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(src)) {
    if (name.startsWith(".")) continue;
    const full = join(src, name);
    if (!statSync(full).isFile()) continue;
    copyFileSync(full, join(dest, name));
    copied.push(name);
  }
  return copied;
}

copyTree(join(here, "dashboard"), join(outDir, "dashboard"));
const shots = copyTree(join(here, "screenshots"), join(outDir, "screenshots"));
if (shots.length < 3) {
  console.error(`token radar: screenshots/ holds ${shots.length} image(s); the hand-in needs 3 — board, detail, filtered`);
  process.exit(1);
}
const badName = shots.find((s) => !/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(s));
if (badName !== undefined) {
  console.error(`token radar: screenshots/${badName}: use letters, digits, dot, dash and underscore only`);
  process.exit(1);
}

// dossier.json goes last: the scorer rebuilds it from this output and compares bytes.
writeFileSync(
  join(outDir, "dossier.json"),
  buildDossier(outDir, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

console.log(
  `token radar: ${snapshot.protocols.length} protocols across ${integrity.lanes.length} lanes, ` +
    `${board.length} ranked (${radar.early_size} early rows, ${radar.live_size} live shown), ${radar.set_aside.length} set aside`,
);
console.log(`token radar: wrote board.json, validation.json, integrity.json, data.js, dashboard/ (${shots.length >= 0 ? "3 files" : ""}), screenshots/ (${shots.length}) and dossier.json under ${outDir}`);
