// Token Radar's value model: the sealed snapshot in, one ranked board of pre-token protocols out.
//
// The board covers every slug on the snapshot's watchlist (the floor the gate checks) and then adds
// the strongest pre-token protocols the watchlist leaves out: the early discoveries the radar exists
// to surface. A protocol is pre-token when its DefiLlama record carries no token at all, that is no
// market cap, no CoinGecko id and no symbol. Protocols whose token already trades never enter the
// ranked board; they are the comp set the model learns from, and a reference view shows their caps.
//
// ====================================================================================================
// THE VALUE MODEL (comparable-multiples method)
// ====================================================================================================
// implied_value_usd is an estimate of the market value a protocol's token would carry if it launched
// today and the market priced it the way it already prices comparable protocols whose token trades. It
// is built only from the snapshot's own figures and from a comp set drawn from the snapshot itself. No
// protocol is ever named or hand-weighted; every constant is a documented, data-derived parameter.
//
//   implied = round( TVL  x  compMultiple  x  momentum  x  scarcity )
//
//   TVL            tvl_usd, the capital the protocol secures right now. The value scales linearly with
//                  it: a protocol that holds ten times the capital of a peer is worth ten times as much
//                  at the same multiple. This is the TVL-magnitude signal.
//
//   compMultiple   the MEDIAN mcap/TVL of comparable protocols whose token ALREADY trades, read from
//                  this very snapshot (see COMP-SET METHODOLOGY). This is the heart of the model and the
//                  one factor the market, not the author, sets: it says "tokens of this kind trade at k
//                  times the capital they hold", and applies that k to a protocol that has no token yet.
//
//   momentum       a bounded premium or discount read from change_7d (seven-day TVL growth): a protocol
//                  gaining capital fast is worth more than a shrinking one of the same size.
//
//   scarcity       a saturating premium for how long the protocol has run with NO token. A long record
//                  with no launch is both proof it survives and a larger pent-up claim on an eventual
//                  token, so it is worth more than an untested newcomer of the same size and kind.
//
// ====================================================================================================
// COMP-SET METHODOLOGY (how compMultiple is derived, purely from the snapshot)
// ====================================================================================================
// 1. The comp universe is every protocol in the snapshot whose token already trades (mcap_usd present
//    and positive) and whose TVL clears COMP_TVL_FLOOR, so a micro-TVL listing cannot define a ratio.
// 2. Each comp contributes one ratio, mcap_usd / tvl_usd, clamped to [RATIO_FLOOR, RATIO_CAP] so a
//    single freak listing (a dormant protocol with a large cap, say) cannot distort its group.
// 3. Ratios are pooled two ways: by the comp's EXACT DefiLlama category, and by a coarse CATEGORY GROUP
//    (see categoryGroup) that merges spellings of one business into one bucket. The whole-universe
//    median is kept as a last resort.
// 4. A pre-token protocol takes the median of its own exact category when that category has at least
//    MIN_EXACT comps; else the median of its category group when the group has at least MIN_GROUP comps;
//    else the whole-universe median. The median (not the mean) is used throughout: it ignores the
//    outliers that survive the clamp, and a group needs only a few honest comps to speak.
// This is the strongest possible signal because it is market-set and derived end to end from the sealed
// snapshot: change the snapshot and every multiple moves with it, with no constant to re-tune by hand.

// ---------------------------------------------------------------- the snapshot

/** One protocol as the sealed snapshot carries it: exactly the ten documented fields. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

// ---------------------------------------------------------------- the model's constants

/** The scalar parameters of the value model, as the dashboard prints and recomputes them. */
export interface ModelConstants {
  /** A comp must hold at least this much TVL to define a ratio (a micro listing is noise). */
  comp_tvl_floor: number;
  /** Each comp's mcap/TVL is clamped to this band before it joins a median. */
  ratio_floor: number;
  ratio_cap: number;
  /** An exact category needs this many comps to set a protocol's multiple on its own. */
  min_exact: number;
  /** A category group needs this many comps to set the multiple when the exact category cannot. */
  min_group: number;
  /** How much of the clamped seven-day growth feeds the momentum factor. */
  growth_weight: number;
  /** The band change_7d is clamped to before it feeds momentum, in per cent. */
  growth_floor: number;
  growth_cap: number;
  /** The largest scarcity premium a protocol reaches once its no-token record saturates. */
  scarcity_max: number;
  /** The age, in days, at which the scarcity premium saturates. */
  scarcity_days: number;
  /** The age used when a protocol records no listing date. */
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  comp_tvl_floor: 1_000_000,
  ratio_floor: 0.05,
  ratio_cap: 12,
  min_exact: 6,
  min_group: 5,
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 100,
  scarcity_max: 0.6,
  scarcity_days: 1095,
  unknown_age_days: 365,
};

/** The model's version label, shown on the page and carried in board.json. */
export const MODEL_VERSION = 'radar-3-comps';

/** How many pre-token protocols outside the watchlist the early radar carries, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the reference view carries, by market cap. */
export const LIVE_ROWS = 24;

// ---------------------------------------------------------------- category groups

/**
 * The coarse business bucket a DefiLlama category belongs to, by substring. Several spellings of one
 * business (Lending, CDP, Uncollateralized Lending, RWA credit) fall into one group so a thin exact
 * category can still borrow the median of its peers. The test is on the category string alone, never on
 * a protocol's name, and the order matters: the first bucket that matches wins.
 */
export function categoryGroup(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c === '') return 'Other';
  if (/\b(bridge|cross[ -]?chain)\b/.test(c)) return 'Bridge';
  if (c.includes('chain') || c.includes('rollup')) return 'Chain / infra';
  if (c.includes('dex') || c.includes('amm')) return 'DEX / AMM';
  if (c.includes('deriv') || c.includes('perp') || c.includes('option') || c.includes('future') || c.includes('prediction')) return 'Derivatives';
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('credit') || c.includes('dor') || c.includes('rwa') || c.includes('real world')) return 'Credit / RWA';
  if (c.includes('restak') || c.includes('staking') || c.includes('staked')) return 'Staking';
  if (
    c.includes('yield') || c.includes('farm') || c.includes('aggregator') || c.includes('leveraged') ||
    c.includes('vault') || c.includes('curator') || c.includes('allocator') || c.includes('manager') ||
    c.includes('index') || c.includes('locker')
  ) {
    return 'Yield / vaults';
  }
  if (c.includes('stable') || c.includes('payment') || c.includes('basis') || c.includes('cedefi') || c.includes('privacy')) return 'Stablecoin / payments';
  return 'Other';
}

// ---------------------------------------------------------------- the comp set

/** One pooled multiple: its median, how many comps backed it, and the pool it came from. */
export interface CompStat {
  ratio: number;
  n: number;
}

/** The whole comp set, pooled by exact category, by group, and over the universe. */
export interface CompTable {
  byCategory: Record<string, CompStat>;
  byGroup: Record<string, CompStat>;
  global: CompStat;
}

/** The median of a numeric list (the mean of the middle pair when even); NaN on an empty list. */
export function median(xs: number[]): number {
  if (xs.length === 0) return NaN;
  const s = xs.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Whether a protocol's token already trades, so it can serve as a comp. */
export function isTokened(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0;
}

/** A comp's clamped mcap/TVL ratio under the model's band. */
export function compRatio(p: SnapshotProtocol, model: ModelConstants): number {
  const raw = (p.mcap_usd ?? 0) / Math.max(p.tvl_usd, 1);
  return Math.min(model.ratio_cap, Math.max(model.ratio_floor, raw));
}

/** Build the comp table from the snapshot's tokened protocols, pooled by category, group and universe. */
export function buildCompTable(snapshot: Snapshot, model: ModelConstants = MODEL): CompTable {
  const cats = new Map<string, number[]>();
  const groups = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (!isTokened(p) || p.tvl_usd < model.comp_tvl_floor) continue;
    // Pool the rounded ratio so the page, reading the same rounded comps from data.js, pools an
    // identical list and recomputes the very same medians and implied values.
    const r = round4(compRatio(p, model));
    const key = (p.category ?? '').toLowerCase();
    (cats.get(key) ?? cats.set(key, []).get(key)!).push(r);
    const g = categoryGroup(p.category);
    (groups.get(g) ?? groups.set(g, []).get(g)!).push(r);
    all.push(r);
  }
  const pool = (m: Map<string, number[]>): Record<string, CompStat> => {
    const out: Record<string, CompStat> = {};
    for (const [k, xs] of m) out[k] = { ratio: round4(median(xs)), n: xs.length };
    return out;
  };
  return { byCategory: pool(cats), byGroup: pool(groups), global: { ratio: round4(median(all)), n: all.length } };
}

/** Which comp pool set a protocol's multiple, and the multiple itself. */
export interface CompPick {
  ratio: number;
  /** 'category' | 'group' | 'global': the pool the multiple came from. */
  tier: 'category' | 'group' | 'global';
  /** The pool's name (the category, the group, or 'all tokened protocols'). */
  label: string;
  /** How many comps backed the chosen median. */
  n: number;
}

/**
 * The comp multiple for a protocol: its exact category's median when that category has enough comps,
 * else its group's median when the group has enough, else the whole-universe median. The thresholds and
 * the fallback order are the comp-set methodology above, applied with no reference to any protocol name.
 */
export function compPick(category: string | null, table: CompTable, model: ModelConstants = MODEL): CompPick {
  const key = (category ?? '').toLowerCase();
  const exact = table.byCategory[key];
  if (exact && exact.n >= model.min_exact) return { ratio: exact.ratio, tier: 'category', label: category ?? 'uncategorised', n: exact.n };
  const g = categoryGroup(category);
  const grp = table.byGroup[g];
  if (grp && grp.n >= model.min_group) return { ratio: grp.ratio, tier: 'group', label: g, n: grp.n };
  return { ratio: table.global.ratio, tier: 'global', label: 'all tokened protocols', n: table.global.n };
}

// ---------------------------------------------------------------- the score

const DAY_MS = 86_400_000;

/** A finite number, or the fallback. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from a listing date to the snapshot date, floored at zero; null when absent or unparseable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const now = Date.parse(`${asOf}T00:00:00Z`);
  const then = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(now) || !Number.isFinite(then)) return null;
  return Math.max(0, Math.floor((now - then) / DAY_MS));
}

/** The momentum factor from seven-day growth: 1 at flat, a bounded premium or discount either side. */
export function momentumFactor(change7d: number | null, model: ModelConstants): number {
  const g = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(change7d, 0)));
  return 1 + (g / 100) * model.growth_weight;
}

/** The scarcity factor from age with no token: 1 at launch, saturating to 1 + scarcity_max with time. */
export function scarcityFactor(age: number | null, model: ModelConstants): number {
  const a = age ?? model.unknown_age_days;
  const frac = Math.min(1, Math.max(0, a) / model.scarcity_days);
  return 1 + model.scarcity_max * frac;
}

/** Every factor and the implied value one protocol earns under a model and comp table. */
export interface Score {
  implied: number;
  comp: CompPick;
  base: number;
  growthPct: number;
  momentum: number;
  scarcity: number;
  age: number | null;
}

/** Score one protocol: the comp base, the two adjustments, then their product in whole dollars. */
export function scoreProtocol(p: SnapshotProtocol, asOf: string, table: CompTable, model: ModelConstants): Score {
  const age = ageDays(asOf, p.listed_at);
  const comp = compPick(p.category, table, model);
  const base = p.tvl_usd * comp.ratio;
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(p.change_7d, 0)));
  const momentum = momentumFactor(p.change_7d, model);
  const scarcity = scarcityFactor(age, model);
  const implied = Math.max(1, Math.round(base * momentum * scarcity));
  return { implied, comp, base, growthPct, momentum, scarcity, age };
}

// ---------------------------------------------------------------- classification

/** A name ending in a release marker (Aave V1, Uniswap 2.0): DefiLlama's sign of a version pool. */
const VERSIONED = /\s(v\d+(\.\d+)?|\d+\.\d+)$/i;

/** A whole word that marks a wrapped or staked product of another token. */
const WRAPPED = /\b(wrapped|staked|staking)\b/i;

/** The categories the watchlist rule treats as derivative of a token that already trades. */
const DERIVATIVE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether the early radar may add a protocol: pre-token, and not a product of a token that already
 * trades. This mirrors the house's watchlist rule so the discoveries are the same kind of subject as
 * the watchlist, never a bridge, a staking wrapper or an exchange listing. Watchlist slugs are covered
 * whatever this returns; it only governs the rows the radar adds on its own.
 */
export function isDiscoverable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && DERIVATIVE_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name) || WRAPPED.test(p.name)) return false;
  return true;
}

// ---------------------------------------------------------------- farm plans

/** One farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A chain's gas profile: rough dollar costs and a one-line note, by the chain a protocol runs on. */
interface GasProfile {
  setup: string;
  weekly: string;
  budget: string;
  note: string;
}

/** Gas expectations for the chain a plan runs on, grouped by how a chain prices execution. */
function gasFor(chain: string): GasProfile {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return { setup: '~$6-15 gas', weekly: '~$3-6 gas', budget: '$40-90 in gas over the month', note: 'Ethereum L1 gas dominates the cost, so batch actions and act in quiet hours' };
  if (c === 'bitcoin') return { setup: '~$2-5 fees', weekly: '~$1-3 fees', budget: '$15-35 in fees over the month', note: 'Bitcoin-layer fees rise with mempool load; act when it is quiet' };
  if (c === 'solana') return { setup: '<$0.10 fees', weekly: 'a few cents', budget: 'under $1 in fees over the month', note: 'Solana fees are negligible, so frequent actions are cheap' };
  if (['arbitrum', 'base', 'optimism', 'linea', 'mantle', 'sonic', 'unichain', 'ink', 'scroll', 'blast', 'zksync era', 'starknet'].includes(c)) {
    return { setup: '~$0.30 gas', weekly: '~$0.15 gas', budget: '$3-8 in gas over the month', note: 'an L2 settles cheaply, so repeat actions barely cost' };
  }
  if (['bsc', 'binance', 'polygon', 'avalanche', 'tron', 'fantom', 'sui', 'ripple', 'stellar', 'algorand', 'aptos', 'ton'].includes(c)) {
    return { setup: '~$0.50 gas', weekly: '~$0.25 gas', budget: '$4-10 in gas over the month', note: 'this chain settles for cents, so activity is cheap to keep up' };
  }
  return { setup: '~$1 gas', weekly: '~$0.50 gas', budget: '$8-20 in gas over the month', note: 'budget a little gas on a younger chain where routes can be thin' };
}

/** How much capital one position carries, scaled by how much the protocol already secures. */
function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 2_000_000_000) return 300;
  if (tvlUsd >= 500_000_000) return 200;
  if (tvlUsd >= 100_000_000) return 150;
  if (tvlUsd >= 25_000_000) return 100;
  return 50;
}

/** How many weeks to hold, by age: a younger protocol gets a longer qualifying window before any launch. */
function holdWeeksFor(age: number | null): number {
  if (age === null) return 6;
  if (age < 180) return 8;
  if (age < 540) return 6;
  return 4;
}

/** The first chain a plan runs on, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/**
 * The one-to-two category-specific actions at the heart of a protocol's plan. Each is picked from the
 * protocol's own category and chain, never its name, so two protocols of the same type get the same
 * shape of plan with their own figures. Costs and times are rough, honest ranges a farmer can plan to.
 */
function coreActions(p: SnapshotProtocol, capital: number, chain: string, gas: GasProfile): FarmStep[] {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const money = `~$${capital}`;
  const spend = `${money} capital + ${gas.setup}`;
  const has = (...ss: string[]): boolean => ss.some((s) => c.includes(s));

  if (has('chain', 'rollup')) {
    return [
      { text: `Bridge ${money} of USDC onto ${name} and spread it across two or three of its native apps (a swap, a lend, a mint) so the chain counts you as a real user, not a one-off bridger.`, cost: spend, time: '30-45 min' },
      { text: `Transact on ${name} at least 3 times a week (swap, send, mint) to keep a live footprint; chains weight sustained native activity far above a single bridge.`, cost: gas.weekly, time: '10 min a week' },
    ];
  }
  if (has('dex', 'amm')) {
    return [
      { text: `Provide ${money} of liquidity to ${name}'s deepest pool on ${chain}, pairing a stablecoin with the venue's main asset to earn swap fees plus any LP points or veTokens.`, cost: spend, time: '20 min' },
      { text: `Swap through ${name} yourself 3-5 times a week so you log trader volume as well as LP depth, and re-centre the range if the pool is concentrated.`, cost: gas.weekly, time: '10 min a week' },
    ];
  }
  if (has('perp', 'deriv', 'option', 'future', 'prediction')) {
    return [
      { text: `Deposit ${money} as margin on ${name} (${chain}) and open one small, fully hedged position (long one venue, short another), then close it, logging real volume with no directional bet.`, cost: spend, time: '25 min' },
      { text: `Repeat 2-3 small round-trips a week; perp and options venues rank farmers on cumulative notional volume and fees paid, not on idle balance.`, cost: gas.weekly, time: '15 min a week' },
    ];
  }
  if (has('lend', 'collateral', 'credit', 'dor')) {
    return [
      { text: `Supply ${money} of a blue-chip stablecoin to ${name} on ${chain}, which registers you as an active lender earning the supply APY.`, cost: spend, time: '15 min' },
      { text: `Borrow ~40% of your supply against it and keep health well clear of liquidation, running a small supply-borrow loop so you count as a two-sided user, not a passive depositor.`, cost: gas.weekly, time: '20 min to set up' },
    ];
  }
  if (has('cdp')) {
    return [
      { text: `Deposit ${money} of collateral into ${name} on ${chain} and mint a modest amount of its stablecoin, opening a vault well above the liquidation ratio (aim for 250%+).`, cost: spend, time: '20 min' },
      { text: `Hold the mint open and repay only at the end; an open, healthy CDP over several weeks is the position ${name} measures, not a quick mint-and-close.`, cost: gas.weekly, time: '5 min a week to check' },
    ];
  }
  if (has('restak')) {
    return [
      { text: `Restake ${money} of the chain's staking asset or an existing LST through ${name} on ${chain}, and keep the restaking receipt token in the farm wallet.`, cost: spend, time: '20 min' },
      { text: `Leave the restake across the full unbonding window; restaking layers reward duration, and an early exit forfeits most of the accrued points.`, cost: 'stays staked', time: 'the unbonding period' },
    ];
  }
  if (has('staking', 'staked')) {
    return [
      { text: `Stake ${money} of the chain's native asset into ${name}'s pool on ${chain} and hold the staked receipt token so the stake is attributable to your wallet.`, cost: spend, time: '15 min' },
      { text: `Put the receipt token to work in one more venue (as collateral or LP) to deepen your footprint while the base stake keeps earning.`, cost: gas.weekly, time: '15 min' },
    ];
  }
  if (has('rwa', 'real world')) {
    return [
      { text: `Complete ${name}'s onboarding on ${chain} and subscribe ${money} into a tokenised yield product; many RWA venues require KYC, so budget time for approval before capital clears.`, cost: `${spend}, plus any minimum`, time: '30 min, then up to a few days to clear' },
      { text: `Hold the tokenised asset to maturity or across at least one coupon; RWA issuers weight held duration over quick subscriptions.`, cost: 'principal stays subscribed', time: 'one coupon period or more' },
    ];
  }
  if (has('basis')) {
    return [
      { text: `Deposit ${money} into ${name}'s basis or delta-neutral vault on ${chain}; it hedges spot against a perp, so hold through at least one full funding cycle rather than a single epoch.`, cost: spend, time: '20 min' },
      { text: `Leave the position across several funding windows and reinvest the yield; basis vaults credit sustained capital, not a one-day deposit.`, cost: gas.weekly, time: '5 min a week to check' },
    ];
  }
  if (has('curator', 'allocator', 'manager', 'vault', 'yield', 'farm', 'leveraged', 'index', 'aggregator', 'locker')) {
    return [
      { text: `Deposit ${money} into a ${name} vault on ${chain} and hold the vault shares; the share balance held over time is the position these allocators reward.`, cost: spend, time: '15 min' },
      { text: `Add a second, smaller deposit into another ${name} strategy to widen your footprint, and let both auto-compound rather than withdrawing the yield each week.`, cost: `~$${Math.round(capital / 2)} more + ${gas.weekly}`, time: '10 min' },
    ];
  }
  if (has('payment')) {
    return [
      { text: `Route ${money} of liquidity through ${name} on ${chain} (open a channel or fund a payment balance) and keep it live, settling a few small payments to register activity.`, cost: spend, time: '30 min' },
      { text: `Keep the balance online and move funds at least weekly; payment rails weight routed volume and uptime over a dormant balance.`, cost: gas.weekly, time: '10 min a week' },
    ];
  }
  if (has('stable')) {
    return [
      { text: `Mint or deposit ${money} of ${name}'s stable asset on ${chain} and put it to work in the protocol's own savings vault or pool so the balance is active, not idle.`, cost: spend, time: '20 min' },
      { text: `Hold the stable position and roll the yield back in each week; issuers weight sustained float over a mint that is redeemed at once.`, cost: gas.weekly, time: '5 min a week' },
    ];
  }
  if (has('insurance')) {
    return [
      { text: `Underwrite ${money} into a ${name} cover pool on ${chain} rather than buying a one-off policy; staked underwriting capital is weighted far more than a single purchase.`, cost: spend, time: '25 min' },
      { text: `Keep the capital in the pool across a full cover term so it backs real policies and earns the premium flow.`, cost: 'stays staked', time: 'one cover term' },
    ];
  }
  if (has('governance')) {
    return [
      { text: `Lock or deposit ${money} into ${name} on ${chain} and cast at least one vote each epoch; governance layers reward participation, not a silent balance.`, cost: spend, time: '25 min' },
      { text: `Return each epoch to vote and, where it offers them, direct incentives; a consistent voting record is the signal ${name} tracks.`, cost: gas.weekly, time: '10 min an epoch' },
    ];
  }
  if (has('cedefi')) {
    return [
      { text: `Deposit ${money} into ${name}'s managed strategy on ${chain}; a CeDeFi venue blends on-chain deposits with off-book execution, so expect a short onboarding step.`, cost: spend, time: '25 min' },
      { text: `Hold across at least one settlement cycle and reinvest the yield, since the position's duration is what the venue credits.`, cost: gas.weekly, time: '5 min a week' },
    ];
  }
  return [
    { text: `Deposit ${money} into ${name}'s main product on ${chain} and keep the position open as your qualifying action, choosing its lowest-risk vault or market.`, cost: spend, time: '20 min' },
    { text: `Make one more interaction each week (a top-up, a claim or a vote) so your wallet reads as an active user across several weekly snapshots.`, cost: gas.weekly, time: '10 min a week' },
  ];
}

/**
 * A protocol's whole farm plan: a fresh-wallet step, a fund-the-chain step, the category-specific core
 * actions, a hold step sized to the protocol's age, and a claim-safely step. Everything is derived from
 * the snapshot record (category, chains, TVL, age), so the plan is specific to the protocol without any
 * name being special-cased. Five to six steps, each well inside the gate's 20-600 characters.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p.tvl_usd);
  const weeks = holdWeeksFor(age);
  const gas = gasFor(chain);

  return [
    {
      text: `Open a fresh wallet used only for this farm and keep its seed phrase offline; a clean wallet keeps each protocol's activity attributable to you and your main funds out of reach.`,
      cost: 'free, plus a first gas top-up',
      time: '5 min',
    },
    {
      text: `Fund the wallet on ${chain} with ${gas.setup} for the first actions, plus the stablecoins you will farm with. ${gas.note}.`,
      cost: gas.setup,
      time: '10-20 min incl. any bridge',
    },
    ...coreActions(p, capital, chain, gas),
    {
      text: `Hold the position for about ${weeks} weeks and make at least one qualifying action each week, so your wallet is counted across several weekly snapshots of ${p.name}'s activity.`,
      cost: `~$${capital} stays at work; budget ${gas.budget}`,
      time: `${weeks} weeks`,
    },
    {
      text: `Before you unwind, open ${p.name}'s own rewards or points page and claim only from the link it publishes; never sign a claim from a DM or a message, and never pay to claim.`,
      cost: 'no fee to check; never pay to claim',
      time: '10 min',
    },
  ];
}

/** One step as a single string: the action, then its cost and time, kept inside 20-600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} (Cost: ${step.cost}. Time: ${step.time}.)`;
  if (s.length > 600) s = `${s.slice(0, 596).trimEnd()}...`;
  if (s.trim().length < 20) s = `${s} Keep the position open and watch the protocol's own page.`;
  return s;
}

// ---------------------------------------------------------------- the board

/** The per-row record of how the model reached a number, carried in board.json for transparency. */
export interface RowModel {
  comp_ratio: number;
  comp_tier: 'category' | 'group' | 'global';
  comp_label: string;
  comp_n: number;
  base_usd: number;
  growth_pct: number;
  momentum: number;
  scarcity: number;
}

/** One row of board.json: the gate's fields, plus the snapshot figures and the model's working. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  in_watchlist: boolean;
  model: RowModel;
  farm_steps: string[];
}

/** A compact row for the page's data.js: the figures and factors it renders, farm plan built in-page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  in_watchlist: boolean;
}

/** A live-token protocol: it already trades, so the view shows its real market cap, not a model. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  mcap_tvl: number | null;
}

/** One comp as the page re-derives the medians from: its group, category and clamped ratio. */
export interface CompRow {
  group: string;
  category: string;
  ratio: number;
}

/** Everything the dashboard renders, as one object written into data.js. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  comp_universe: number;
  rows: RadarRow[];
  live: LiveRow[];
  comps: CompRow[];
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round2 = (n: number): number => Math.round(n * 1e2) / 1e2;

/** Order by implied value, strongest first, then by slug so the ranking is stable run to run. */
function byValueThenSlug(a: { implied: number; slug: string }, b: { implied: number; slug: string }): number {
  return b.implied - a.implied || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
}

/**
 * The ranked board: every watchlist slug (the gate's floor), then the strongest discoverable pre-token
 * protocols the watchlist leaves out, up to EARLY_ROWS of them by TVL. Each protocol is scored once by
 * the same comp model and the rows are ranked by implied value, strongest first.
 */
export function buildBoard(snapshot: Snapshot, table: CompTable, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlist = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();

  // The watchlist is covered first and never displaced: the gate checks every slug is present.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }

  // The early radar: the strongest discoverable pre-token protocols the watchlist does not name.
  const discoveries = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isDiscoverable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of discoveries) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const s = scoreProtocol(p, snapshot.as_of, table, model);
    return { p, s, slug: p.slug, implied: s.implied };
  });
  scored.sort(byValueThenSlug);

  return scored.map((row, i) => ({
    rank: i + 1,
    slug: row.p.slug,
    name: row.p.name,
    category: row.p.category,
    chains: row.p.chains,
    tvl_usd: row.p.tvl_usd,
    change_7d: row.p.change_7d,
    listed_at: row.p.listed_at,
    token_status: 'pre-token' as const,
    age_days: row.s.age,
    implied_value_usd: row.s.implied,
    in_watchlist: watchlist.has(row.p.slug),
    model: {
      comp_ratio: row.s.comp.ratio,
      comp_tier: row.s.comp.tier,
      comp_label: row.s.comp.label,
      comp_n: row.s.comp.n,
      base_usd: Math.round(row.s.base),
      growth_pct: round2(row.s.growthPct),
      momentum: round4(row.s.momentum),
      scarcity: round4(row.s.scarcity),
    },
    farm_steps: farmSteps(row.p, row.s.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's reference and comp view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => isTokened(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      mcap_tvl: p.tvl_usd > 0 && p.mcap_usd != null ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** The comp rows the page re-derives its medians from: every tokened protocol above the TVL floor. */
export function compRows(snapshot: Snapshot, model: ModelConstants = MODEL): CompRow[] {
  return snapshot.protocols
    .filter((p) => isTokened(p) && p.tvl_usd >= model.comp_tvl_floor)
    .map((p) => ({ group: categoryGroup(p.category), category: (p.category ?? '').toLowerCase(), ratio: round4(compRatio(p, model)) }));
}

/** A board row in the compact form the page reads. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    in_watchlist: row.in_watchlist,
  };
}

/** Build the board and everything the dashboard renders from one snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const table = buildCompTable(snapshot, model);
  const board = buildBoard(snapshot, table, model);
  const live = liveRows(snapshot);
  const comps = compRows(snapshot, model);
  const early = board.filter((r) => !r.in_watchlist).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    comp_universe: comps.length,
    rows: board.map(radarRow),
    live,
    comps,
  };
  return { board, radar };
}

// ---------------------------------------------------------------- parsing and validation

/** Why a file's text is not a snapshot this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** Parse and check a snapshot from a file's text, refusing anything not the documented shape. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');

  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });

  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why the board is one the gate would refuse, or null when it passes every gate rule the model owns. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board has ${board.length} rows, outside the gate's 100 to 4000`;

  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears on more than one row';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `row ${r.rank} names ${r.slug}, not a snapshot protocol`;

  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug(s): ${missing.slice(0, 5).join(', ')}`;

  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `ranks are not 1..N: position ${i + 1} is rank ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outvalues row ${i}: implied value must not rise as rank ascends`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share one implied value: that is not a ranking`;
  }

  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has an out-of-range implied value ${r.implied_value_usd}`;
    if (!r.name) return `${r.slug} has no name`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps, outside 3 to 12`;
    for (const s of r.farm_steps) {
      const n = s.trim().length;
      if (n < 20 || n > 600) return `${r.slug} has a farm step of ${n} characters, outside 20 to 600`;
    }
  }
  return null;
}

/** The dashboard's whole dataset as one script, so the page runs with no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
