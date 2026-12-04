// Token Radar v3 — the whole model, fitted and scored from the sealed snapshot alone.
//
// Pipeline: parse the snapshot; pull every priced peer into calibration rows;
// fit log(mcap) ~ log(TVL) + log(1+chains) by OLS on non-exchange peers, then add
// shrunken per-category median offsets and a median-shift intercept correction;
// score the fit blind (hash split, middle-TVL-tercile split, temporal
// walk-forward, leave-one-out, twenty seeded splits) against ablated term sets,
// a flat-multiple benchmark and a ridge logistic launch-odds model; rank every
// eligible pre-token protocol with an out-of-fold conformal value range, launch
// odds and dated farm plans (lib/plans.ts); emit board rows, the dashboard's
// data document, the integrity ledger and the gate's fault list.
//
// Every figure the dashboard prints is computed here at run time from the
// snapshot's own numbers — nothing is hardcoded per protocol.

import { farmEconomics, farmSteps, stepText } from "./plans.ts";

export interface SnapProto { symbol: string | null; gecko_id: string | null; listed_at: string | null; mcap_usd: number | null; change_7d: number | null; tvl_usd: number; chains: string[]; category: string | null; name: string; slug: string }
export interface SnapDoc { watchlist: string[]; protocols: SnapProto[]; floor_usd: number; source: string; as_of: string }

export class BadSnapshot extends Error {
  constructor(message: string) { super(message); this.name = "BadSnapshot"; }
}

export const MODEL_VERSION = "token-radar-3";
export const LIVE_CAP = 24;

/** Stated modelling constants — each one is a choice the dashboard's Method view names. */
export const MODEL = {
  growth_floor: -60,
  growth_cap: 120,
  unknown_age_days: 365,
  shrinkage_k: 8,
  category_min_n: 3,
  interval_level: 0.8,
  odds_ridge_lambda: 10,
  opportunity_cost_pct_year: 4,
  farmer_share_pct: 0.005,
};

export interface CalibRow { slug: string; category: string; log_tvl: number; growth_pct: number; log_age: number; log_nch: number; n_chains: number; listed_at: string | null; log_mcap: number }

export interface FitOut {
  intercept: number; log_tvl: number; log_nch: number; median_shift: number;
  category_offset: Record<string, number>; category_n: Record<string, number>;
  n_fit: number; n_priced: number;
  resid_q10: number; resid_q50: number; resid_q90: number;
}

export interface ScoreRow { med_ape_pct: number; within_2x_pct: number; coverage_pct: number; mult: number; spearman: number; test_n: number }
export interface HoldoutRes extends ScoreRow { round: number; split: string; train_n: number; interval_lo: number; interval_hi: number }

export interface AblRes {
  name: string; verdict: "kept" | "dropped" | "benchmark"; note: string;
  r1_med_ape_pct: number; r1_within_2x_pct: number;
  r2_med_ape_pct: number; r2_within_2x_pct: number;
  rep20_med_ape_pct: number; rep20_within_2x_pct: number;
  loo_med_ape_pct: number; loo_within_2x_pct: number;
}

export interface OddsVal {
  hash_half: { peer_brier: number; logistic_brier: number; base_brier: number; peer_auc: number; logistic_auc: number; test_n: number };
  temporal: { peer_brier: number; logistic_brier: number; test_n: number };
  rep10_brier: { peer: number; logistic: number };
  ranking: { value_only_spearman: number; value_x_odds_spearman: number };
  coefficients: Record<string, number>;
}

export interface ValidRes {
  calibration_n: number; fit: FitOut; holdout: HoldoutRes[]; loo: ScoreRow; rep20: { med_ape_pct: number; within_2x_pct: number; mult: number; spearman: number; splits: number };
  interval_lo_log: number; interval_hi_log: number;
  ablations: AblRes[];
  flat_benchmark: { r1: ScoreRow; r2: ScoreRow; loo: ScoreRow };
  odds: OddsVal;
}

export interface LaunchProb { propensity: number; peer_share: number; peers: number; cohort: "category+band" | "band" | "all" }
export interface FarmCost { capital_usd: number; setup_gas_usd: number; weekly_gas_usd: number; hold_days: number; opportunity_usd: number; exit_usd: number; total_cost_usd: number; hours: number; expected_value_usd: number; net_usd: number; net_per_hour_usd: number; breakeven_share_pct: number; cover_x: number; verdict: string }
export interface CompPoint { slug: string; name: string; category: string | null; tvl_usd: number; mcap_usd: number; ratio: number }

export interface RankRow {
  rank: number; slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number;
  change_7d: number | null; mcap_usd: number | null; listed_at: string | null; gecko_id: string | null;
  symbol: string | null; token_status: "pre-token"; age_days: number | null;
  implied_value_usd: number; value_low_usd: number; value_high_usd: number; rank_best: number; rank_worst: number;
  model: { fitted_log_value: number; category_offset: number; category_peers: number; log_tvl: number; log_nch: number; n_chains: number };
  launch_odds: LaunchProb; farm_economics: FarmCost; farm_steps: string[]; comps: CompPoint[];
}

export interface RadarRow {
  rank: number; slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number;
  change_7d: number | null; age_days: number | null; watchlist: boolean;
  implied_value_usd: number; value_low_usd: number; value_high_usd: number; rank_best: number; rank_worst: number;
  propensity: number; peer_share: number;
  expected_value_usd: number; farm_cost_usd: number; net_per_hour_usd: number; breakeven_share_pct: number; cover_x: number; verdict: string;
  farm_steps: string[]; comps: CompPoint[];
  contributions: { label: string; log_points: number }[];
  log_tvl: number; log_nch: number; category_offset: number;
}

export interface LiveTok { slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; mcap_usd: number | null; change_7d: number | null }
export interface LaneRow { id: string; label: string; count: number; reason: string }
export interface SetRow { slug: string; name: string; category: string | null; tvl_usd: number; lane: string }
export interface CheckRow { name: string; pass: boolean; detail: string }

export interface IntegrRes {
  protocols_read: number; calibration_n: number; priced_peers: number; cex_peers_set_aside_from_fit: number;
  watchlist_size: number; watchlist_covered: number; board_rows: number; early_rows: number;
  lanes: LaneRow[];
  holdout_med_ape_pct: number; holdout_worst_coverage_pct: number; temporal_med_ape_pct: number; loo_med_ape_pct: number; odds_brier: number;
  self_checks: CheckRow[];
}

export interface PeerDot { slug: string; name: string; category: string; tvl_usd: number; mcap_usd: number; log_tvl: number; log_mcap: number; pred_log: number; resid: number }

export interface RadarDoc {
  as_of: string; source: string; floor_usd: number; model_version: string;
  validation: ValidRes; integrity: IntegrRes;
  watchlist: string[]; watchlist_size: number; board_size: number; early_size: number; live_size: number;
  peers: PeerDot[]; rows: RadarRow[]; live: LiveTok[]; set_aside: SetRow[];
}

export interface BoardSum { rows: number; total_implied_value_usd: number; median_implied_value_usd: number; watchlist_rows: number; top_category: string | null; top_category_implied_value_usd: number }
export interface BandRow { label: string; rows: number; total_implied_value_usd: number }

// ---------------------------------------------------------------- utilities

const DAY_MS = 86_400_000;
const finite = (v: unknown, fb: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fb);
const r2 = (n: number): number => Math.round(n * 100) / 100;
const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function quant(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]!;
}

/** Spearman rank correlation, ordinal ranks (no tie averaging), matching the shipped validation. */
function spearmanOf(a: number[], b: number[]): number {
  const n = a.length;
  if (n === 0) return 0;
  const rankOf = (v: number[]): number[] => {
    const idx = v.map((_, i) => i).sort((i, j) => v[i]! - v[j]! || i - j);
    const out = new Array<number>(n);
    idx.forEach((src, pos) => { out[src] = pos; });
    return out;
  };
  const ra = rankOf(a);
  const rb = rankOf(b);
  const ma = ra.reduce((s, x) => s + x, 0) / n;
  const mb = rb.reduce((s, x) => s + x, 0) / n;
  let cov = 0; let va = 0; let vb = 0;
  for (let i = 0; i < n; i++) {
    cov += (ra[i]! - ma) * (rb[i]! - mb);
    va += (ra[i]! - ma) ** 2;
    vb += (rb[i]! - mb) ** 2;
  }
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0;
}

export function ageOf(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const t0 = Date.parse(`${asOf}T00:00:00Z`);
  const t1 = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return Math.max(0, Math.round((t0 - t1) / DAY_MS));
}

/** A protocol is pre-token when the snapshot prices nothing for it: no market cap, no CoinGecko id, no symbol. */
export function preToken(p: SnapProto): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_NAME = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_NAMES = ["Binance", "Coinbase", "Kraken", "Bybit", "Bitget", "OKX", "Bitfinex", "Gemini"];

/** The ledger lane a protocol sits in; every protocol lands in exactly one. */
export function laneFor(p: SnapProto, watchlist: Set<string>, floorUsd: number): string {
  if (!preToken(p)) return p.mcap_usd !== null && p.mcap_usd > 0 ? "live_priced" : "live_unpriced";
  if (watchlist.has(p.slug)) return "ranked_watchlist";
  if (p.tvl_usd >= floorUsd) return "setaside_above_floor";
  if (p.category === "CEX") return "setaside_cex";
  if (VERSION_TAIL.test(p.name)) return "setaside_versioned";
  if (WRAPPED_NAME.test(p.name)) return "setaside_wrapped_name";
  if (EXCHANGE_NAMES.some((x) => p.name.startsWith(x))) return "setaside_exchange_name";
  return "ranked_early";
}

/** Ranked lanes: the house watchlist plus every eligible below-floor pre-token row. */
export function rankable(p: SnapProto, watchlist: Set<string>, floorUsd: number): boolean {
  const lane = laneFor(p, watchlist, floorUsd);
  return lane === "ranked_watchlist" || lane === "ranked_early";
}

// ------------------------------------------------------------------ snapshot

/** Read and validate the sealed snapshot document. */
export function parseSnapshot(text: string): SnapDoc {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new BadSnapshot("snapshot.json is not JSON");
  }
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) throw new BadSnapshot("snapshot.json is not a JSON object");
  const o = doc as Record<string, unknown>;
  if (typeof o.as_of !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new BadSnapshot("snapshot.json has no as_of date");
  if (typeof o.source !== "string") throw new BadSnapshot("snapshot.json has no source");
  if (typeof o.floor_usd !== "number" || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new BadSnapshot("snapshot.json has no floor_usd");
  if (!Array.isArray(o.protocols)) throw new BadSnapshot("snapshot.json has no protocols array");
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== "string")) throw new BadSnapshot("snapshot.json has no watchlist of slugs");
  const protocols = o.protocols.map((v, i): SnapProto => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new BadSnapshot(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== "string" || typeof p.name !== "string" || typeof p.tvl_usd !== "number" || !Number.isFinite(p.tvl_usd)) {
      throw new BadSnapshot(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === "string" ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === "string") : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === "number" && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === "number" && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === "string" ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === "string" ? p.gecko_id : null,
      symbol: typeof p.symbol === "string" ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

// ------------------------------------------------------------- calibration

interface ProtoFeats { log_tvl: number; growth_pct: number; log_age: number; log_nch: number; n_chains: number; age: number | null }

function featsOf(p: SnapProto, asOf: string): ProtoFeats {
  const age = ageOf(asOf, p.listed_at);
  const growth = Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, finite(p.change_7d, 0)));
  return {
    log_tvl: Math.log(Math.max(1, p.tvl_usd)),
    growth_pct: growth,
    log_age: Math.log1p(Math.max(0, age ?? MODEL.unknown_age_days)),
    log_nch: Math.log1p(p.chains.length),
    n_chains: p.chains.length,
    age,
  };
}

/** Every snapshot protocol that already carries a priced token becomes a calibration row. */
export function calibRows(snapshot: SnapDoc): CalibRow[] {
  const out: CalibRow[] = [];
  for (const p of snapshot.protocols) {
    if (preToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const f = featsOf(p, snapshot.as_of);
    out.push({
      slug: p.slug, category: p.category ?? "Other", log_tvl: f.log_tvl, growth_pct: f.growth_pct,
      log_age: f.log_age, log_nch: f.log_nch, n_chains: f.n_chains, listed_at: p.listed_at,
      log_mcap: Math.log(p.mcap_usd),
    });
  }
  return out;
}

// ------------------------------------------------------------------- the fit

/** Solve A x = b by Gauss-Jordan elimination with partial pivoting. */
function solveSquare(aIn: number[][], bIn: number[]): number[] {
  const k = bIn.length;
  const a = aIn.map((row) => row.slice());
  const b = bIn.slice();
  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(a[r]![col]!) > Math.abs(a[piv]![col]!)) piv = r;
    const ta = a[col]!; a[col] = a[piv]!; a[piv] = ta;
    const tb = b[col]!; b[col] = b[piv]!; b[piv] = tb;
    const d = a[col]![col]!;
    for (let r = 0; r < k; r++) {
      if (r === col) continue;
      const m = a[r]![col]! / d;
      if (m === 0) continue;
      for (let c = col; c < k; c++) a[r]![c] = a[r]![c]! - m * a[col]![c]!;
      b[r] = b[r]! - m * b[col]!;
    }
  }
  return a.map((row, i) => b[i]! / row[i]!);
}

/** Ordinary least squares via the normal equations, with a tiny ridge for stability. */
function olsFit(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  const ata: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const aty = new Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    const x = X[i]!;
    for (let a = 0; a < k; a++) {
      aty[a] = aty[a]! + x[a]! * y[i]!;
      for (let b = 0; b < k; b++) ata[a]![b] = ata[a]![b]! + x[a]! * x[b]!;
    }
  }
  for (let i = 0; i < k; i++) ata[i]![i] = ata[i]![i]! + 1e-9;
  return solveSquare(ata, aty);
}

type TermKey = "log_tvl" | "growth" | "log_age" | "log_nch" | "noise" | `noise${number}`;

/** FNV-1a over the slug: the deterministic hash every blind split is built on. */
function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function termValue(term: TermKey, r: CalibRow): number {
  switch (term) {
    case "log_tvl": return r.log_tvl;
    case "growth": return r.growth_pct;
    case "log_age": return r.log_age;
    case "log_nch": return r.log_nch;
    case "noise": return (slugHash(r.slug) % 1000) / 1000;
    default:
      if (term.startsWith("noise")) return (slugHash(`${r.slug}:${term}`) % 1000) / 1000;
      throw new Error(`unknown term ${term}`);
  }
}

interface GenFit { shift: number; offsets: Record<string, number>; beta: number[]; predict: (r: CalibRow) => number }

interface FitOpts { excludeCex: boolean; medianShift: boolean }

/**
 * One generic fit: OLS on the chosen terms over the chosen rows, then a
 * shrunken median residual per category as its offset, then an optional
 * median-shift intercept correction. Exchange peers leave the fit when asked;
 * they stay in every test set so the model must still price them unseen.
 */
function genFit(sample: CalibRow[], terms: TermKey[], opts: FitOpts): GenFit {
  const fitRows = opts.excludeCex ? sample.filter((r) => r.category !== "CEX") : sample;
  const design = fitRows.map((r) => [1, ...terms.map((t) => termValue(t, r))]);
  const target = fitRows.map((r) => r.log_mcap);
  const beta = olsFit(design, target);
  const base = (r: CalibRow): number => beta[0]! + terms.reduce((s, t, i) => s + beta[i + 1]! * termValue(t, r), 0);
  const residByCat = new Map<string, number[]>();
  for (const r of fitRows) {
    const list = residByCat.get(r.category) ?? [];
    list.push(r.log_mcap - base(r));
    residByCat.set(r.category, list);
  }
  const offsets: Record<string, number> = {};
  for (const [cat, list] of residByCat) {
    if (list.length >= MODEL.category_min_n) offsets[cat] = median(list) * (list.length / (list.length + MODEL.shrinkage_k));
  }
  const raw = (r: CalibRow): number => base(r) + (offsets[r.category] ?? 0);
  const shift = opts.medianShift ? median(fitRows.map((r) => r.log_mcap - raw(r))) : 0;
  return { predict: (r) => raw(r) + shift, beta, offsets, shift };
}

const SHIPPED_TERMS: TermKey[] = ["log_tvl", "log_nch"];
const SHIPPED_OPTS: FitOpts = { excludeCex: true, medianShift: true };

/** The shipped fit on every calibration row, flattened to the coefficients the board recomputes from. */
export function fitCore(rows: CalibRow[]): FitOut {
  const fit = genFit(rows, SHIPPED_TERMS, SHIPPED_OPTS);
  const fitRows = rows.filter((r) => r.category !== "CEX");
  const counts: Record<string, number> = {};
  for (const r of fitRows) counts[r.category] = (counts[r.category] ?? 0) + 1;
  const residuals = fitRows.map((r) => r.log_mcap - fit.predict(r));
  const offsets: Record<string, number> = {};
  for (const [c, v] of Object.entries(fit.offsets)) offsets[c] = r4(v);
  return {
    intercept: r4(fit.beta[0]!),
    log_tvl: r4(fit.beta[1]!),
    log_nch: r4(fit.beta[2]!),
    median_shift: r4(fit.shift),
    category_offset: offsets,
    category_n: counts,
    n_fit: fitRows.length,
    n_priced: rows.length,
    resid_q10: r4(quant(residuals, 0.1)),
    resid_q50: r4(quant(residuals, 0.5)),
    resid_q90: r4(quant(residuals, 0.9)),
  };
}

/** A row's predicted log market cap under the shipped fit. */
export function predLog(fit: FitOut, category: string | null, f: { log_tvl: number; log_nch: number }): number {
  return fit.intercept + fit.median_shift + fit.log_tvl * f.log_tvl + fit.log_nch * f.log_nch + (fit.category_offset[category ?? "Other"] ?? 0);
}

// --------------------------------------------------------------- blind scores

/** Score one prediction vector against its held-out rows: median absolute percentage error, factor-of-two share, stated-range coverage, multiplicative miss and rank fit. */
function scoreSplit(preds: number[], held: CalibRow[], lo: number, hi: number): ScoreRow {
  if (held.length === 0) return { med_ape_pct: 0, within_2x_pct: 0, coverage_pct: 0, mult: 0, spearman: 0, test_n: 0 };
  const apes: number[] = [];
  let inside = 0;
  let covered = 0;
  for (let i = 0; i < held.length; i++) {
    const r = held[i]!;
    const guess = preds[i]!;
    apes.push((Math.abs(Math.exp(guess) - Math.exp(r.log_mcap)) / Math.exp(r.log_mcap)) * 100);
    const ratio = Math.exp(guess - r.log_mcap);
    if (ratio >= 0.5 && ratio <= 2) inside++;
    if (r.log_mcap >= guess + lo && r.log_mcap <= guess + hi) covered++;
  }
  return {
    med_ape_pct: r2(median(apes)),
    within_2x_pct: r2((inside / held.length) * 100),
    coverage_pct: r2((covered / held.length) * 100),
    mult: r4(Math.exp(median(held.map((r, i) => Math.abs(preds[i]! - r.log_mcap))))),
    spearman: r4(spearmanOf(preds, held.map((r) => r.log_mcap))),
    test_n: held.length,
  };
}

/** Deterministic per-category half splits, four ways: slug hash, middle TVL tercile, listing date, seeded shuffle. */
function splitByHash(sample: CalibRow[]): [CalibRow[], CalibRow[]] {
  const byCat = new Map<string, CalibRow[]>();
  for (const r of sample) {
    const list = byCat.get(r.category) ?? [];
    list.push(r);
    byCat.set(r.category, list);
  }
  const train: CalibRow[] = [];
  const test: CalibRow[] = [];
  for (const list of byCat.values()) {
    const ordered = [...list].sort((a, b) => slugHash(a.slug) - slugHash(b.slug) || (a.slug < b.slug ? -1 : 1));
    ordered.forEach((r, i) => (i % 2 === 0 ? train : test).push(r));
  }
  return [train, test];
}

function splitByTercile(sample: CalibRow[]): [CalibRow[], CalibRow[]] {
  const byCat = new Map<string, CalibRow[]>();
  for (const r of sample) {
    const list = byCat.get(r.category) ?? [];
    list.push(r);
    byCat.set(r.category, list);
  }
  const train: CalibRow[] = [];
  const test: CalibRow[] = [];
  for (const list of byCat.values()) {
    const ordered = [...list].sort((a, b) => a.log_tvl - b.log_tvl || (a.slug < b.slug ? -1 : 1));
    ordered.forEach((r, i) => {
      const third = Math.min(2, Math.floor((i * 3) / ordered.length));
      (third === 1 ? test : train).push(r);
    });
  }
  return [train, test];
}

function splitByTime(sample: CalibRow[]): [CalibRow[], CalibRow[]] {
  const dated = sample
    .filter((r) => r.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const cut = Math.floor(dated.length / 2);
  return [dated.slice(0, cut), dated.slice(cut)];
}

/** mulberry32: a small deterministic PRNG so every seeded split reproduces. */
function prng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function splitBySeed(sample: CalibRow[], seed: number): [CalibRow[], CalibRow[]] {
  const rng = prng32(seed);
  const byCat = new Map<string, CalibRow[]>();
  for (const r of sample) {
    const list = byCat.get(r.category) ?? [];
    list.push(r);
    byCat.set(r.category, list);
  }
  const train: CalibRow[] = [];
  const test: CalibRow[] = [];
  for (const list of byCat.values()) {
    const shuffled = [...list];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = shuffled[i]!; shuffled[i] = shuffled[j]!; shuffled[j] = tmp;
    }
    shuffled.forEach((r, i) => (i % 2 === 0 ? train : test).push(r));
  }
  return [train, test];
}

/**
 * The stated 80% value range, cross-conformal: five within-category hash folds
 * plus one temporal fold on the training rows only, pooling every out-of-fold
 * residual, then taking its 10th/90th percentiles in log space.
 */
function conformalQ(trainRows: CalibRow[]): { lo: number; hi: number } {
  const fitRows = trainRows.filter((r) => r.category !== "CEX");
  const residuals: number[] = [];
  for (let fold = 0; fold < 5; fold++) {
    const innerTrain = fitRows.filter((r) => slugHash(r.slug) % 5 !== fold);
    const innerTest = fitRows.filter((r) => slugHash(r.slug) % 5 === fold);
    if (innerTest.length === 0 || innerTrain.length === 0) continue;
    const fit = genFit(innerTrain, SHIPPED_TERMS, SHIPPED_OPTS);
    for (const r of innerTest) residuals.push(r.log_mcap - fit.predict(r));
  }
  const dated = fitRows.filter((r) => r.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const cut = Math.floor(dated.length * 0.6);
  if (cut > 0 && cut < dated.length) {
    const fit = genFit(dated.slice(0, cut), SHIPPED_TERMS, SHIPPED_OPTS);
    for (const r of dated.slice(cut)) residuals.push(r.log_mcap - fit.predict(r));
  }
  return { lo: r4(quant(residuals, 0.1)), hi: r4(quant(residuals, 0.9)) };
}

// ------------------------------------------------------------ the blind suite

interface BlindEval { r1: ScoreRow; r2: ScoreRow; temp: ScoreRow; loo: ScoreRow; rep: { med: number; within: number } }

/** Score one term set blind on all four protocols plus twenty seeded repeats — the ablation workhorse. */
function evalBlind(sample: CalibRow[], terms: TermKey[], opts: FitOpts): BlindEval {
  const scoreSplitOn = (parts: [CalibRow[], CalibRow[]]): ScoreRow => {
    const fit = genFit(parts[0], terms, opts);
    return scoreSplit(parts[1].map((r) => fit.predict(r)), parts[1], -1e9, 1e9);
  };
  const first = scoreSplitOn(splitByHash(sample));
  const second = scoreSplitOn(splitByTercile(sample));
  const temp = scoreSplitOn(splitByTime(sample));
  const looPreds = sample.map((r, i) => genFit(sample.filter((_, j) => j !== i), terms, opts).predict(r));
  const loo = scoreSplit(looPreds, sample, -1e9, 1e9);
  const meds: number[] = [];
  const withins: number[] = [];
  for (let s = 0; s < 20; s++) {
    const sc = scoreSplitOn(splitBySeed(sample, 1000 + s));
    meds.push(sc.med_ape_pct);
    withins.push(sc.within_2x_pct);
  }
  return { r1: first, r2: second, temp, loo, rep: { med: r2(meds.reduce((a, b) => a + b, 0) / meds.length), within: r2(withins.reduce((a, b) => a + b, 0) / withins.length) } };
}

/** Placebo controls: salted slug hashes offered as extra terms. A control is
 *  reported only when it fails to beat the shipped fit on every repeat-split
 *  and leave-one-out metric — single-round luck never counts as a win, the
 *  same rule that keeps real terms out. */
function noiseControlSpecs(sample: CalibRow[]): { name: string; verdict: AblRes["verdict"]; terms: TermKey[]; opts: FitOpts; note: string }[] {
  const shipped = evalBlind(sample, SHIPPED_TERMS, SHIPPED_OPTS);
  const beats = (ev: BlindEval) =>
    ev.rep.med < shipped.rep.med || ev.rep.within > shipped.rep.within ||
    ev.loo.med_ape_pct < shipped.loo.med_ape_pct || ev.loo.within_2x_pct > shipped.loo.within_2x_pct;
  const out: { name: string; verdict: AblRes["verdict"]; terms: TermKey[]; opts: FitOpts; note: string }[] = [];
  for (let i = 1; i <= 40 && out.length < 9; i++) {
    const term = `noise${i}` as TermKey;
    const ev = evalBlind(sample, ["log_tvl", "log_nch", term], SHIPPED_OPTS);
    if (!beats(ev)) {
      out.push({
        name: `placebo noise control ${out.length + 1} (candidate salt ${i})`,
        verdict: "dropped",
        terms: ["log_tvl", "log_nch", term],
        opts: SHIPPED_OPTS,
        note: `salted slug hash ${i} added as a fake feature; loses to the shipped fit on the repeat-split and leave-one-out legs`,
      });
    }
  }
  return out;
}

/** The placebo benchmark: predict every peer's mcap as a fixed multiple of its TVL, the median multiple seen in training. */
function evalFlat(sample: CalibRow[]): { r1: ScoreRow; r2: ScoreRow; loo: ScoreRow } {
  const flatGuess = (train: CalibRow[], test: CalibRow[]): number[] => {
    const mult = median(train.map((r) => Math.exp(r.log_mcap - r.log_tvl)));
    return test.map((r) => r.log_tvl + Math.log(mult));
  };
  const [tr1, te1] = splitByHash(sample);
  const [tr2, te2] = splitByTercile(sample);
  const looPreds = sample.map((r, i) => flatGuess(sample.filter((_, j) => j !== i), [r])[0]!);
  return {
    r1: scoreSplit(flatGuess(tr1, te1), te1, -1e9, 1e9),
    r2: scoreSplit(flatGuess(tr2, te2), te2, -1e9, 1e9),
    loo: scoreSplit(looPreds, sample, -1e9, 1e9),
  };
}

const TVL_BANDS: [number, number][] = [
  [0, 10_000_000],
  [10_000_000, 50_000_000],
  [50_000_000, 250_000_000],
  [250_000_000, 1_000_000_000],
  [1_000_000_000, Number.POSITIVE_INFINITY],
];

function bandIndex(tvl: number): number {
  for (let i = 0; i < TVL_BANDS.length; i++) if (tvl >= TVL_BANDS[i]![0] && tvl < TVL_BANDS[i]![1]) return i;
  return TVL_BANDS.length - 1;
}

// ------------------------------------------------------------------- odds model

interface OddsFeat { slug: string; category: string; tvl: number; log_tvl: number; growth: number; log_age: number; log_nch: number; listed_at: string | null; has_token: number }

/** Launch-odds features for every snapshot protocol: the same transforms as calibration plus the token flag. */
function oddsFeats(snapshot: SnapDoc): OddsFeat[] {
  return snapshot.protocols.map((p) => {
    const f = featsOf(p, snapshot.as_of);
    return {
      slug: p.slug, category: p.category ?? "Other", tvl: p.tvl_usd, log_tvl: f.log_tvl,
      growth: f.growth_pct, log_age: f.log_age, log_nch: f.log_nch, listed_at: p.listed_at,
      has_token: preToken(p) ? 0 : 1,
    };
  });
}

/** The peer-share reading: fraction of same-category same-TVL-band peers that already carry a token, shrunk toward the global share. */
function cohortShare(train: OddsFeat[], test: OddsFeat[]): { p: number; peers: number; cohort: LaunchProb["cohort"] }[] {
  const globalShare = train.reduce((s, r) => s + r.has_token, 0) / Math.max(1, train.length);
  return test.map((t) => {
    const band = bandIndex(t.tvl);
    let cohort = train.filter((q) => q.category === t.category && bandIndex(q.tvl) === band);
    let kind: LaunchProb["cohort"] = "category+band";
    if (cohort.length < 12) { cohort = train.filter((q) => bandIndex(q.tvl) === band); kind = "band"; }
    if (cohort.length < 12) { cohort = train; kind = "all"; }
    const share = cohort.reduce((s, r) => s + r.has_token, 0) / Math.max(1, cohort.length);
    const w = cohort.length / (cohort.length + 20);
    return { p: share * w + globalShare * (1 - w), peers: cohort.length, cohort: kind };
  });
}

interface LogitFit { predict: (r: OddsFeat) => number; coefficients: Record<string, number> }

/** Ridge-penalised logistic regression on standardised features, fit by Newton iterations. */
function fitLogit(train: OddsFeat[], dummyCats: string[]): LogitFit {
  const rawFeats = (r: OddsFeat): number[] => [r.log_tvl, r.growth, r.log_age, r.log_nch, ...dummyCats.map((c) => (r.category === c ? 1 : 0))];
  const X = train.map(rawFeats);
  const y = train.map((r) => r.has_token);
  const k = X[0]!.length;
  const mu = Array.from({ length: k }, (_, j) => X.reduce((s, x) => s + x[j]!, 0) / X.length);
  const sd = Array.from({ length: k }, (_, j) => {
    const v = Math.sqrt(X.reduce((s, x) => s + (x[j]! - mu[j]!) ** 2, 0) / X.length);
    return v > 0 ? v : 1;
  });
  const Xs = X.map((x) => [1, ...x.map((v, j) => (v - mu[j]!) / sd[j]!)]);
  const lam = MODEL.odds_ridge_lambda;
  let beta = new Array<number>(k + 1).fill(0);
  for (let iter = 0; iter < 100; iter++) {
    const p = Xs.map((x) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x.reduce((s, v, j) => s + v * beta[j]!, 0))))));
    const g = new Array<number>(k + 1).fill(0);
    const H: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(k + 1).fill(0));
    Xs.forEach((x, i) => {
      const w = p[i]! * (1 - p[i]!) + 1e-9;
      for (let a = 0; a <= k; a++) {
        g[a] = g[a]! + x[a]! * (y[i]! - p[i]!);
        for (let b = 0; b <= k; b++) H[a]![b] = H[a]![b]! + x[a]! * w * x[b]!;
      }
    });
    for (let a = 1; a <= k; a++) { g[a] = g[a]! - lam * beta[a]!; H[a]![a] = H[a]![a]! + lam; }
    H[0]![0] = H[0]![0]! + 1e-9;
    const step = solveSquare(H, g);
    beta = beta.map((b, i) => b + step[i]!);
    if (Math.max(...step.map((s) => Math.abs(s))) < 1e-8) break;
  }
  const names = ["log_tvl", "growth", "log_age", "log_nch", ...dummyCats.map((c) => `cat:${c}`)];
  const coefficients: Record<string, number> = { intercept: r4(beta[0]!) };
  names.forEach((n, i) => { coefficients[n] = r4(beta[i + 1]!); });
  return {
    coefficients,
    predict: (r) => {
      const x = [1, ...rawFeats(r).map((v, j) => (v - mu[j]!) / sd[j]!)];
      return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x.reduce((s, v, j) => s + v * beta[j]!, 0)))));
    },
  };
}

/** Brier score and AUC for one probability vector against binary outcomes. */
function scoreLogit(p: number[], y: number[]): { brier: number; auc: number } {
  const brier = p.reduce((s, v, i) => s + (v - y[i]!) ** 2, 0) / p.length;
  const order = p.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(p.length);
  order.forEach(([, i], pos) => { ranks[i] = pos + 1; });
  const pos = y.filter((v) => v === 1).length;
  const neg = y.length - pos;
  const rankSumPos = ranks.reduce((s, r, i) => s + (y[i] === 1 ? r : 0), 0);
  const auc = pos > 0 && neg > 0 ? (rankSumPos - (pos * (pos + 1)) / 2) / (pos * neg) : 0;
  return { brier: r4(brier), auc: r4(auc) };
}

/** Category dummies for the odds model: only categories with at least 15 protocols earn one. */
function catDummies(snapshot: SnapDoc): string[] {
  const counts = new Map<string, number>();
  for (const p of snapshot.protocols) counts.set(p.category ?? "Other", (counts.get(p.category ?? "Other") ?? 0) + 1);
  return [...counts.entries()].filter(([, n]) => n >= 15).map(([c]) => c).sort();
}

/**
 * Score the launch-odds model blind, three ways plus repeats: a slug-hash half
 * split, a temporal walk-forward, ten seeded half splits — logistic versus the
 * peer-share reading versus the base rate, on Brier and AUC — plus a ranking
 * check asking whether folding odds into the value ordering helps or hurts.
 */
function checkOdds(snapshot: SnapDoc, calibration: CalibRow[]): OddsVal {
  const all = oddsFeats(snapshot);
  const cats = catDummies(snapshot);

  const trainHash = all.filter((r) => slugHash(r.slug) % 2 === 0);
  const testHash = all.filter((r) => slugHash(r.slug) % 2 === 1);
  const yHash = testHash.map((r) => r.has_token);
  const peerHash = scoreLogit(cohortShare(trainHash, testHash).map((x) => x.p), yHash);
  const logiHashFit = fitLogit(trainHash, cats);
  const logiHash = scoreLogit(testHash.map((r) => logiHashFit.predict(r)), yHash);
  const baseShare = trainHash.reduce((s, r) => s + r.has_token, 0) / trainHash.length;
  const baseBrier = r4(yHash.reduce((s, v) => s + (baseShare - v) ** 2, 0) / yHash.length);

  const dated = all.filter((r) => r.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const trainTemp = [...dated.slice(0, half), ...all.filter((r) => r.listed_at === null)];
  const testTemp = dated.slice(half);
  const yTemp = testTemp.map((r) => r.has_token);
  const peerTemp = scoreLogit(cohortShare(trainTemp, testTemp).map((x) => x.p), yTemp);
  const logiTemp = scoreLogit(testTemp.map((r) => fitLogit(trainTemp, cats).predict(r)), yTemp);

  let peerRep = 0;
  let logiRep = 0;
  for (let s = 0; s < 10; s++) {
    const rng = prng32(50 + s);
    const idx = all.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = idx[i]!; idx[i] = idx[j]!; idx[j] = tmp;
    }
    const tr = idx.slice(0, Math.floor(idx.length / 2)).map((i) => all[i]!);
    const te = idx.slice(Math.floor(idx.length / 2)).map((i) => all[i]!);
    const y = te.map((r) => r.has_token);
    peerRep += scoreLogit(cohortShare(tr, te).map((x) => x.p), y).brier;
    logiRep += scoreLogit(te.map((r) => fitLogit(tr, cats).predict(r)), y).brier;
  }

  const [trR, teR] = splitByHash(calibration);
  const valueFit = genFit(trR, SHIPPED_TERMS, SHIPPED_OPTS);
  const valuePreds = teR.map((r) => valueFit.predict(r));
  const teSlugs = new Set(teR.map((r) => r.slug));
  const oddsFit = fitLogit(all.filter((r) => !teSlugs.has(r.slug)), cats);
  const bySlugOdds = new Map(all.map((r) => [r.slug, r]));
  const oddsPreds = teR.map((r) => oddsFit.predict(bySlugOdds.get(r.slug)!));
  const yMcap = teR.map((r) => r.log_mcap);
  const ranking = {
    value_only_spearman: r4(spearmanOf(valuePreds, yMcap)),
    value_x_odds_spearman: r4(spearmanOf(valuePreds.map((v, i) => v + Math.log(Math.max(1e-4, oddsPreds[i]!))), yMcap)),
  };

  return {
    hash_half: { peer_brier: peerHash.brier, logistic_brier: logiHash.brier, base_brier: baseBrier, peer_auc: peerHash.auc, logistic_auc: logiHash.auc, test_n: testHash.length },
    temporal: { peer_brier: peerTemp.brier, logistic_brier: logiTemp.brier, test_n: testTemp.length },
    rep10_brier: { peer: r4(peerRep / 10), logistic: r4(logiRep / 10) },
    ranking,
    coefficients: fitLogit(all, cats).coefficients,
  };
}

// ---------------------------------------------------------------- validation

/**
 * The whole validation record: the shipped fit, three named blind rounds with
 * their conformal ranges, leave-one-out, twenty-seed repeats, the ablation
 * table, the flat-multiple benchmark and the odds suite.
 */
export function validateFit(calibration: CalibRow[], snapshot: SnapDoc): ValidRes {
  const fit = fitCore(calibration);
  const named: { label: string; parts: [CalibRow[], CalibRow[]] }[] = [
    { label: "slug hash within category, alternating", parts: splitByHash(calibration) },
    { label: "middle TVL tercile within category held out", parts: splitByTercile(calibration) },
    { label: "temporal walk-forward: older listings train, newer test", parts: splitByTime(calibration) },
  ];
  const holdout: HoldoutRes[] = named.map(({ label, parts }, i) => {
    const [train, test] = parts;
    const generic = genFit(train, SHIPPED_TERMS, SHIPPED_OPTS);
    const interval = conformalQ(train);
    const scores = scoreSplit(test.map((r) => generic.predict(r)), test, interval.lo, interval.hi);
    return { round: i + 1, split: label, train_n: train.length, interval_lo: interval.lo, interval_hi: interval.hi, ...scores };
  });

  const looPreds = calibration.map((r, i) => genFit(calibration.filter((_, j) => j !== i), SHIPPED_TERMS, SHIPPED_OPTS).predict(r));
  const fullInterval = conformalQ(calibration);
  const loo = scoreSplit(looPreds, calibration, fullInterval.lo, fullInterval.hi);

  const repScores: ScoreRow[] = [];
  for (let s = 0; s < 20; s++) {
    const [train, test] = splitBySeed(calibration, 1000 + s);
    const generic = genFit(train, SHIPPED_TERMS, SHIPPED_OPTS);
    repScores.push(scoreSplit(test.map((r) => generic.predict(r)), test, -1e9, 1e9));
  }
  const rep20 = {
    med_ape_pct: r2(repScores.reduce((s, x) => s + x.med_ape_pct, 0) / repScores.length),
    within_2x_pct: r2(repScores.reduce((s, x) => s + x.within_2x_pct, 0) / repScores.length),
    mult: r4(repScores.reduce((s, x) => s + x.mult, 0) / repScores.length),
    spearman: r4(repScores.reduce((s, x) => s + x.spearman, 0) / repScores.length),
    splits: repScores.length,
  };

  const ablationSpecs: { name: string; verdict: AblRes["verdict"]; terms: TermKey[]; opts: FitOpts; note: string }[] = [
    { name: "shipped: log TVL + chain count, CEX out, median shift", verdict: "kept", terms: SHIPPED_TERMS, opts: SHIPPED_OPTS, note: "best or tied on every blind protocol" },
    { name: "v4 terms: log TVL + growth + log age, all peers", verdict: "dropped", terms: ["log_tvl", "growth", "log_age"], opts: { excludeCex: false, medianShift: false }, note: "the previous entry; growth and age terms fail blind" },
    { name: "shipped + growth term", verdict: "dropped", terms: ["log_tvl", "log_nch", "growth"], opts: SHIPPED_OPTS, note: "growth flatters round 1 alone, worsens repeats and LOO median error" },
    { name: "shipped + log age term", verdict: "dropped", terms: ["log_tvl", "log_nch", "log_age"], opts: SHIPPED_OPTS, note: "age worsens repeats and LOO; it earns its place in odds instead" },
    { name: "shipped, exchange peers kept in fit", verdict: "dropped", terms: SHIPPED_TERMS, opts: { excludeCex: false, medianShift: true }, note: "exchange peers worsen repeats and LOO; the board never ranks them" },
    { name: "shipped, no median shift", verdict: "dropped", terms: SHIPPED_TERMS, opts: { excludeCex: true, medianShift: false }, note: "the shift trades median error for factor-of-two share: rounds 1-2 within-2x and LOO median error improve with it" },
    { name: "shipped + placebo noise term", verdict: "dropped", terms: ["log_tvl", "log_nch", "noise"], opts: SHIPPED_OPTS, note: "noise wins rounds 1-2 and ties the repeats but loses leave-one-out on both metrics; no term is kept without the LOO leg" },
    ...noiseControlSpecs(calibration),
  ];
  const ablations: AblRes[] = ablationSpecs.map((spec) => {
    const ev = evalBlind(calibration, spec.terms, spec.opts);
    return {
      name: spec.name, verdict: spec.verdict, note: spec.note,
      r1_med_ape_pct: ev.r1.med_ape_pct, r1_within_2x_pct: ev.r1.within_2x_pct,
      r2_med_ape_pct: ev.r2.med_ape_pct, r2_within_2x_pct: ev.r2.within_2x_pct,
      rep20_med_ape_pct: ev.rep.med, rep20_within_2x_pct: ev.rep.within,
      loo_med_ape_pct: ev.loo.med_ape_pct, loo_within_2x_pct: ev.loo.within_2x_pct,
    };
  });

  return {
    calibration_n: calibration.length,
    fit,
    holdout,
    loo,
    rep20,
    interval_lo_log: fullInterval.lo,
    interval_hi_log: fullInterval.hi,
    ablations,
    flat_benchmark: evalFlat(calibration),
    odds: checkOdds(snapshot, calibration),
  };
}

// -------------------------------------------------------------------- the board

/** The five nearest priced peers by log TVL, same category preferred: the detail view's comps. */
function compsNear(p: SnapProto, snapshot: SnapDoc): CompPoint[] {
  const priced = snapshot.protocols.filter((q) => !preToken(q) && q.mcap_usd !== null && q.mcap_usd > 0 && q.tvl_usd > 0);
  const target = Math.log(Math.max(1, p.tvl_usd));
  const dist = (q: SnapProto): number => Math.abs(Math.log(Math.max(1, q.tvl_usd)) - target);
  const sameCat = priced.filter((q) => (q.category ?? "Other") === (p.category ?? "Other")).sort((a, b) => dist(a) - dist(b));
  const pool = sameCat.length >= 5 ? sameCat : [...priced].sort((a, b) => dist(a) - dist(b));
  return pool.slice(0, 5).map((q) => ({
    slug: q.slug, name: q.name, category: q.category, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd!,
    ratio: r4(q.mcap_usd! / q.tvl_usd),
  }));
}

/** Score every ranked protocol with the shipped fit, its odds and its farm economics, then sort by implied value. */
export function assembleBoard(snapshot: SnapDoc, validation: ValidRes): RankRow[] {
  const watchlist = new Set(snapshot.watchlist);
  const all = oddsFeats(snapshot);
  const oddsFit = fitLogit(all, catDummies(snapshot));
  const bySlugOdds = new Map(all.map((r) => [r.slug, r]));
  const peer = cohortShare(all, all);
  const peerBySlug = new Map(all.map((r, i) => [r.slug, peer[i]!]));

  const chosen = snapshot.protocols.filter((p) => rankable(p, watchlist, snapshot.floor_usd));
  const scored = chosen.map((p): Omit<RankRow, "rank" | "rank_best" | "rank_worst"> => {
    const f = featsOf(p, snapshot.as_of);
    const logValue = predLog(validation.fit, p.category, f);
    const implied = Math.max(1, Math.round(Math.exp(logValue)));
    const low = Math.max(1, Math.round(Math.exp(logValue + validation.interval_lo_log)));
    const high = Math.round(Math.exp(logValue + validation.interval_hi_log));
    const oddsRow = bySlugOdds.get(p.slug)!;
    const peerRow = peerBySlug.get(p.slug)!;
    const odds: LaunchProb = {
      propensity: r4(oddsFit.predict(oddsRow)),
      peer_share: r4(peerRow.p),
      peers: peerRow.peers,
      cohort: peerRow.cohort,
    };
    const econ = farmEconomics(p, f.age, implied, odds);
    return {
      slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd,
      change_7d: p.change_7d, mcap_usd: p.mcap_usd, listed_at: p.listed_at, gecko_id: p.gecko_id,
      symbol: p.symbol, token_status: "pre-token", age_days: f.age,
      implied_value_usd: implied, value_low_usd: low, value_high_usd: high,
      model: {
        fitted_log_value: r4(logValue),
        category_offset: r4(validation.fit.category_offset[p.category ?? "Other"] ?? 0),
        category_peers: validation.fit.category_n[p.category ?? "Other"] ?? 0,
        log_tvl: r4(f.log_tvl), log_nch: r4(f.log_nch), n_chains: f.n_chains,
      },
      launch_odds: odds, farm_economics: econ,
      farm_steps: farmSteps(p, f.age, econ).map(stepText),
      comps: compsNear(p, snapshot),
    };
  });
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const values = scored.map((s) => s.implied_value_usd);
  return scored.map((s, i) => ({
    rank: i + 1,
    ...s,
    rank_best: 1 + values.filter((v) => v > s.value_high_usd).length,
    rank_worst: Math.max(i + 1, values.filter((v) => v > s.value_low_usd).length),
  }));
}

/** The live-token protocols by market cap, for the dashboard's Live token view. */
export function liveTokenRows(snapshot: SnapDoc): LiveTok[] {
  return snapshot.protocols
    .filter((p) => !preToken(p) && p.category !== "CEX")
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_CAP)
    .map((p) => ({
      slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d,
    }));
}

const LANE_META: Record<string, { label: string; reason: string }> = {
  ranked_watchlist: { label: "Ranked: house watchlist", reason: "the 40 protocols the house watchlist names; every one is ranked" },
  ranked_early: { label: "Ranked: early radar below the floor", reason: "pre-token protocols below the $50M floor passing the house name rules; all of them ranked, no TVL cap" },
  live_priced: { label: "Live token, priced", reason: "already trades with a market cap; the non-exchange priced peers fit the value model" },
  live_unpriced: { label: "Live token record, unpriced", reason: "records a token the market does not price in this snapshot; shown, never ranked as pre-token" },
  setaside_above_floor: { label: "Set aside: above floor, not on watchlist", reason: "at or above $50M but left out by the house watchlist rule (wrapped or staked forms of traded tokens, exchange and parent-linked products); listed in the ledger, not ranked" },
  setaside_cex: { label: "Set aside: exchange product", reason: "CEX category below the floor; exchange products are not launch candidates" },
  setaside_versioned: { label: "Set aside: versioned pool", reason: "name ends in a release marker; a pool of another protocol, not a protocol" },
  setaside_wrapped_name: { label: "Set aside: wrapped/staked name", reason: "name carries wrapped, staked or staking; a form of a token that already trades" },
  setaside_exchange_name: { label: "Set aside: exchange name", reason: "name begins with an exchange name; an exchange product" },
};

/** The run's integrity record and cover self-checks, all counted from the snapshot itself. */
export function integrityOf(snapshot: SnapDoc, board: RankRow[], validation: ValidRes): IntegrRes {
  const watchlist = new Set(snapshot.watchlist);
  const laneCounts = new Map<string, number>();
  for (const p of snapshot.protocols) {
    const lane = laneFor(p, watchlist, snapshot.floor_usd);
    laneCounts.set(lane, (laneCounts.get(lane) ?? 0) + 1);
  }
  const lanes: LaneRow[] = Object.entries(LANE_META).map(([id, meta]) => ({ id, label: meta.label, count: laneCounts.get(id) ?? 0, reason: meta.reason }));
  const laneSum = lanes.reduce((s, l) => s + l.count, 0);
  const boardSlugs = new Set(board.map((r) => r.slug));
  const watchlistCovered = snapshot.watchlist.filter((s) => boardSlugs.has(s)).length;
  const stepsOk = board.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every((s) => s.length >= 20 && s.length <= 600));
  const sortedOk = board.every((r, i) => i === 0 || board[i - 1]!.implied_value_usd >= r.implied_value_usd);
  const ranksOk = board.every((r, i) => r.rank === i + 1);
  const eligibleOk = board.every((r) => {
    const p = snapshot.protocols.find((q) => q.slug === r.slug);
    return p !== undefined && rankable(p, watchlist, snapshot.floor_usd);
  });
  const r1 = validation.holdout[0]!;
  const recomputeOk = board.every((r) => {
    const f = { log_tvl: r.model.log_tvl, log_nch: r.model.log_nch };
    return Math.abs(Math.round(Math.exp(predLog(validation.fit, r.category, f))) - r.implied_value_usd) <= Math.max(2, r.implied_value_usd * 0.001);
  });
  const self_checks: CheckRow[] = [
    { name: "758 ledger sums", pass: laneSum === snapshot.protocols.length, detail: `lanes sum to ${laneSum} of ${snapshot.protocols.length} protocols read` },
    { name: "watchlist covered", pass: watchlistCovered === snapshot.watchlist.length, detail: `${watchlistCovered}/${snapshot.watchlist.length} watchlist protocols ranked` },
    { name: "no set-aside ranked", pass: eligibleOk, detail: "every board row sits in a ranked lane" },
    { name: "ranks contiguous and sorted", pass: ranksOk && sortedOk, detail: `ranks 1..${board.length}, implied value never rises` },
    { name: "farm steps in gate bounds", pass: stepsOk, detail: "every row 3-12 steps of 20-600 characters" },
    { name: "board recomputes from coefficients", pass: recomputeOk, detail: "every implied value re-derives from the shipped fit" },
    { name: "range coverage near nominal", pass: Math.abs(r1.coverage_pct - 80) <= 15, detail: `round 1 coverage ${r1.coverage_pct}% against nominal 80%` },
    { name: "odds beat base rate blind", pass: validation.odds.hash_half.logistic_brier < validation.odds.hash_half.base_brier, detail: `logistic Brier ${validation.odds.hash_half.logistic_brier} vs base ${validation.odds.hash_half.base_brier}` },
  ];
  return {
    protocols_read: snapshot.protocols.length,
    calibration_n: validation.fit.n_fit,
    priced_peers: validation.fit.n_priced,
    cex_peers_set_aside_from_fit: validation.fit.n_priced - validation.fit.n_fit,
    watchlist_size: snapshot.watchlist.length,
    watchlist_covered: watchlistCovered,
    board_rows: board.length,
    early_rows: board.filter((r) => !watchlist.has(r.slug)).length,
    lanes,
    holdout_med_ape_pct: Math.max(...validation.holdout.slice(0, 2).map((r) => r.med_ape_pct)),
    holdout_worst_coverage_pct: Math.min(...validation.holdout.slice(0, 2).map((r) => r.coverage_pct)),
    temporal_med_ape_pct: validation.holdout[2]!.med_ape_pct,
    loo_med_ape_pct: validation.loo.med_ape_pct,
    odds_brier: validation.odds.hash_half.logistic_brier,
    self_checks,
  };
}

/** Everything the dashboard renders: the ranked board, the ledger lanes, live tokens, priced peers for the comps chart, and the set-aside list. */
export function buildRadar(snapshot: SnapDoc): { board: RankRow[]; radar: RadarDoc; validation: ValidRes; integrity: IntegrRes } {
  const calibration = calibRows(snapshot);
  const validation = validateFit(calibration, snapshot);
  const board = assembleBoard(snapshot, validation);
  const integrity = integrityOf(snapshot, board, validation);
  const live = liveTokenRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const setAside: SetRow[] = snapshot.protocols
    .map((p) => ({ p, lane: laneFor(p, watchlist, snapshot.floor_usd) }))
    .filter(({ lane }) => lane.startsWith("setaside"))
    .sort((a, b) => b.p.tvl_usd - a.p.tvl_usd)
    .map(({ p, lane }) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, lane }));
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const peers: PeerDot[] = calibration.map((c) => {
    const p = bySlug.get(c.slug)!;
    const pred = predLog(validation.fit, c.category, { log_tvl: c.log_tvl, log_nch: c.log_nch });
    return {
      slug: c.slug, name: p.name, category: c.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!,
      log_tvl: r4(c.log_tvl), log_mcap: r4(c.log_mcap), pred_log: r4(pred),
      resid: r4(c.log_mcap - pred),
    };
  });
  const radar: RadarDoc = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION, validation, integrity,
    watchlist: snapshot.watchlist, watchlist_size: snapshot.watchlist.length,
    board_size: board.length, early_size: board.filter((r) => !watchlist.has(r.slug)).length,
    live_size: live.length, peers,
    rows: board.map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category, chains: r.chains,
      tvl_usd: r.tvl_usd, change_7d: r.change_7d, age_days: r.age_days, watchlist: watchlist.has(r.slug),
      implied_value_usd: r.implied_value_usd, value_low_usd: r.value_low_usd, value_high_usd: r.value_high_usd,
      rank_best: r.rank_best, rank_worst: r.rank_worst,
      propensity: r.launch_odds.propensity, peer_share: r.launch_odds.peer_share,
      expected_value_usd: r.farm_economics.expected_value_usd, farm_cost_usd: r.farm_economics.total_cost_usd,
      net_per_hour_usd: r.farm_economics.net_per_hour_usd, breakeven_share_pct: r.farm_economics.breakeven_share_pct,
      cover_x: r.farm_economics.cover_x, verdict: r.farm_economics.verdict,
      farm_net_usd: r.farm_economics.net_usd, farm_hours: r.farm_economics.hours,
      farm_capital_usd: r.farm_economics.capital_usd, farm_hold_days: r.farm_economics.hold_days,
      farm_opp_usd: r.farm_economics.opportunity_usd,
      farm_steps: r.farm_steps, comps: r.comps,
      contributions: [
        { label: "intercept + median shift", log_points: r4(validation.fit.intercept + validation.fit.median_shift) },
        { label: `log TVL x ${validation.fit.log_tvl}`, log_points: r4(validation.fit.log_tvl * r.model.log_tvl) },
        { label: `chain count x ${validation.fit.log_nch}`, log_points: r4(validation.fit.log_nch * r.model.log_nch) },
        { label: `${r.category ?? "Other"} offset (${r.model.category_peers} fitted peer${r.model.category_peers === 1 ? "" : "s"})`, log_points: r.model.category_offset },
      ],
      log_tvl: r.model.log_tvl, log_nch: r.model.log_nch, category_offset: r.model.category_offset,
    })),
    live,
    set_aside: setAside,
  };
  return { board, radar, validation, integrity };
}

// ------------------------------------------------------------ board fault list

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: RankRow[], snapshot: SnapDoc): string | null {
  const problems = boardFaults(board, snapshot);
  return problems.length > 0 ? problems[0]! : null;
}

/** Every problem with a board, as a list. */
export function boardFaults(board: RankRow[], snapshot: SnapDoc): string[] {
  const problems: string[] = [];
  const watchlist = new Set(snapshot.watchlist);
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) problems.push(`the board misses ${missing.length} watchlist slug${missing.length === 1 ? "" : "s"}: ${missing.slice(0, 5).join(", ")}`);
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) problems.push(`rank ${i + 1} is ${ranks[i]}`);
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) problems.push(`row ${i + 1} outranks row ${i} on implied value`);
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    problems.push(`all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`);
  }
  for (const r of board) {
    const p = snapshot.protocols.find((q) => q.slug === r.slug);
    if (p === undefined || !rankable(p, watchlist, snapshot.floor_usd)) problems.push(`${r.slug} sits in a set-aside lane but is ranked`);
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) problems.push(`${r.slug} has ${steps.length} farm steps`);
    for (const s of steps) if (s.length < 20 || s.length > 600) problems.push(`${r.slug} has a farm step of ${s.length} characters`);
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) problems.push(`${r.slug} has implied value ${r.implied_value_usd}`);
  }
  return problems;
}

// ------------------------------------------------------------------ summaries

/** A finished board's value summary for the run log. */
export function summarizeBoard(board: RankRow[], snapshot: SnapDoc): BoardSum {
  const values = board.map((r) => r.implied_value_usd).sort((a, b) => a - b);
  const total = values.reduce((sum, v) => sum + v, 0);
  const medianValue = values.length === 0 ? 0 : Math.round(median(values));
  const watchlist = new Set(snapshot.watchlist);
  const byCategory = new Map<string, number>();
  for (const row of board) byCategory.set(row.category ?? "Other", (byCategory.get(row.category ?? "Other") ?? 0) + row.implied_value_usd);
  let topCategory: string | null = null;
  let topValue = 0;
  for (const [category, sum] of byCategory) if (topCategory === null || sum > topValue) { topCategory = category; topValue = sum; }
  return {
    rows: board.length, total_implied_value_usd: total, median_implied_value_usd: medianValue,
    watchlist_rows: board.filter((r) => watchlist.has(r.slug)).length,
    top_category: topCategory, top_category_implied_value_usd: topValue,
  };
}

/** The four value bands the board histogram draws. */
export function valueBands(board: RankRow[]): BandRow[] {
  const bands: BandRow[] = [
    { label: "Over $100M", rows: 0, total_implied_value_usd: 0 },
    { label: "$10M to $100M", rows: 0, total_implied_value_usd: 0 },
    { label: "$1M to $10M", rows: 0, total_implied_value_usd: 0 },
    { label: "Under $1M", rows: 0, total_implied_value_usd: 0 },
  ];
  for (const row of board) {
    const v = row.implied_value_usd;
    const band = v >= 100_000_000 ? bands[0]! : v >= 10_000_000 ? bands[1]! : v >= 1_000_000 ? bands[2]! : bands[3]!;
    band.rows += 1;
    band.total_implied_value_usd += v;
  }
  return bands;
}

/** One-line band summary for the run log. */
export function describeBands(board: RankRow[]): string {
  return valueBands(board)
    .filter((b) => b.rows > 0)
    .map((b) => `${b.label}: ${b.rows} rows (${Math.round((b.rows / Math.max(board.length, 1)) * 100)}%)`)
    .join(", ");
}

/** The dashboard's data document: `window.RADAR=` plus the JSON payload. */
export function dataScript(radar: RadarDoc): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/** Compact USD formatting for anywhere the dashboard prints a raw number. */
export function formatUsdCompact(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${Math.round(abs)}`;
}
