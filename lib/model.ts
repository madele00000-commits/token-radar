// Token Radar's value model: the sealed snapshot in, one ranked board of pre-token protocols out.
//
// The board covers every slug on the snapshot's watchlist (the floor the gate checks) and then adds
// the strongest pre-token protocols the watchlist leaves out: the early discoveries the radar exists
// to surface. A protocol is pre-token when its DefiLlama record carries no token at all, that is no
// market cap, no CoinGecko id and no symbol. Protocols whose token already trades never enter the
// ranked board; they are set apart in a reference view with their real market caps.
//
// Implied value is an estimate of the fully-diluted valuation a protocol's token would carry if it
// launched today and the market valued it the way it values comparable live tokens. It is built only
// from the snapshot's own figures, through five named factors, and no protocol is ever named or
// hand-weighted:
//
//   captureRatio  a mcap/TVL multiple that fades with log10(TVL): small protocols trade at a richer
//                 multiple of the capital they hold, mega protocols at a thinner one.
//   base          tvl_usd x captureRatio: the capital the protocol secures, valued at that multiple.
//   momentum      1 +/- a bounded premium read from change_7d (seven-day TVL growth).
//   longevity     a saturating premium for running longer with no token (proven, and more owed).
//   category      a per-category multiple for how richly a protocol's type captures token value.
//   chain         a per-chain quality multiple, the best chain a protocol runs on, with a spread bonus.
//
//   implied = round( base x momentum x longevity x category x chain )
//
// The factors and their constants are stated on the dashboard and recomputed there in app.js, so the
// page's arithmetic and board.json's numbers are visibly the same model.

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

/** The scalar constants of the value model, as the dashboard prints them. */
export interface ModelConstants {
  /** The mcap/TVL multiple at $1M of TVL (log10 = 6), before it fades. */
  capture_at_1m: number;
  /** How much the capture multiple fades per 10x of TVL. */
  capture_fade: number;
  /** The floor the capture multiple never falls below. */
  capture_floor: number;
  /** How much of the clamped seven-day growth feeds the momentum factor. */
  growth_weight: number;
  /** The band change_7d is clamped to before it feeds momentum, in per cent. */
  growth_floor: number;
  growth_cap: number;
  /** The longevity factor at zero age, and the extra it reaches at full age. */
  longevity_floor: number;
  longevity_range: number;
  /** The age, in days, at which the longevity premium saturates. */
  longevity_days: number;
  /** The age used when a protocol records no listing date. */
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  capture_at_1m: 1.8,
  capture_fade: 0.35,
  capture_floor: 0.45,
  growth_weight: 0.8,
  growth_floor: -40,
  growth_cap: 60,
  longevity_floor: 0.7,
  longevity_range: 0.6,
  longevity_days: 1460,
  unknown_age_days: 365,
};

/** The model's version label, shown on the page and carried in board.json. */
export const MODEL_VERSION = 'radar-2';

/** How many pre-token protocols outside the watchlist the early radar carries, by TVL. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the reference view carries, by market cap. */
export const LIVE_ROWS = 24;

// ---------------------------------------------------------------- the category factor

// A per-category multiple for how richly a protocol's type tends to capture token value against the
// capital it holds. A chain or a DEX turns fees and gas into deep token demand; a vault curator or an
// allocator runs on thin margins and a thinner token premium. The lookup is by substring, so a
// category DefiLlama spells in several ways still lands on one weight. No protocol name appears here.
interface CategoryRule {
  match: string[];
  /** Substrings that veto this rule even when `match` hits, so "onchain" never reads as "chain". */
  avoid?: string[];
  mult: number;
  note: string;
}

const CATEGORY_RULES: CategoryRule[] = [
  { match: ['chain', 'rollup'], avoid: ['onchain', 'cross chain', 'crosschain'], mult: 1.6, note: 'a base chain prices in its whole gas and fee economy' },
  { match: ['dex', 'amm'], mult: 1.35, note: 'a venue earns swap fees and routes deep liquidity' },
  { match: ['derivative', 'perp', 'option', 'future'], mult: 1.35, note: 'a derivatives venue captures taker and funding fees' },
  { match: ['restak'], mult: 1.3, note: 'restaking layers carry a high speculative token premium' },
  { match: ['launchpad', 'index'], mult: 1.25, note: 'a launch or index layer taxes the flow it sits on' },
  { match: ['lend', 'collateral', 'cdp', 'credit'], mult: 1.2, note: 'lending and CDP markets earn a spread on borrowed capital' },
  { match: ['staking', 'staked'], mult: 1.05, note: 'staking routers skim a commission on yield' },
  { match: ['yield', 'farm', 'leveraged'], mult: 1.0, note: 'yield layers price near the capital they rotate' },
  { match: ['stable', 'payment', 'cedefi', 'basis'], mult: 1.0, note: 'issuers and payment rails earn on float and settlement' },
  { match: ['rwa', 'real world'], mult: 0.9, note: 'tokenised real-world assets carry a regulated, thinner premium' },
  { match: ['insurance', 'governance'], mult: 0.9, note: 'cover and governance layers monetise a narrow slice' },
  { match: ['curator', 'allocator', 'manager', 'vault'], mult: 0.8, note: 'curators and allocators run on a thin management margin' },
];

/** The category multiple and the sentence that explains it; a null or unmatched category is neutral. */
export function categoryFactor(category: string | null): { mult: number; note: string } {
  const c = (category ?? '').toLowerCase();
  if (c !== '') {
    for (const rule of CATEGORY_RULES) {
      if ((rule.avoid ?? []).some((a) => c.includes(a))) continue;
      if (rule.match.some((m) => c.includes(m))) return { mult: rule.mult, note: rule.note };
    }
  }
  return { mult: 1.0, note: 'an unclassified protocol is valued at the capital it holds, with no type premium' };
}

// ---------------------------------------------------------------- the chain factor

// A per-chain quality multiple: a token launched where liquidity is deep and buyers are many supports
// a richer valuation than one stranded on a young or thin chain. A protocol takes the best chain it
// runs on, plus a small bonus for spanning three or more, since cross-chain reach widens its market.
const CHAIN_QUALITY: Record<string, number> = {
  ethereum: 1.15,
  solana: 1.1,
  bitcoin: 1.08,
  arbitrum: 1.05,
  base: 1.05,
  optimism: 1.03,
  bsc: 1.0,
  binance: 1.0,
  polygon: 1.0,
  avalanche: 1.0,
  tron: 1.0,
  sui: 0.98,
  hyperliquid: 1.0,
  'hyperliquid l1': 1.0,
};

/** The default quality for a chain the table does not name: a younger or thinner venue. */
const CHAIN_DEFAULT = 0.92;

/** The chain multiple for a protocol: its best chain's quality, with a reach bonus for 3+ chains. */
export function chainFactor(chains: string[]): { mult: number; best: string; note: string } {
  if (chains.length === 0) return { mult: CHAIN_DEFAULT, best: 'an unnamed chain', note: 'no chain on record, valued at the thin-venue default' };
  let best = chains[0]!;
  let quality = CHAIN_DEFAULT;
  for (const chain of chains) {
    const q = CHAIN_QUALITY[chain.toLowerCase()] ?? CHAIN_DEFAULT;
    if (q > quality) {
      quality = q;
      best = chain;
    }
  }
  const spread = chains.length >= 3 ? 0.05 : 0;
  const mult = Math.round((quality + spread) * 1000) / 1000;
  const note = spread > 0 ? `${best} is its deepest venue, with a reach bonus for ${chains.length} chains` : `${best} is its deepest venue`;
  return { mult, best, note };
}

// ---------------------------------------------------------------- the score

const DAY_MS = 86_400_000;

/** A finite number, or the fallback. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from a listing date to the snapshot date, floored at zero; null when the date is absent or unparseable. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const now = Date.parse(`${asOf}T00:00:00Z`);
  const then = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(now) || !Number.isFinite(then)) return null;
  return Math.max(0, Math.floor((now - then) / DAY_MS));
}

/** The capture multiple at a given TVL: rich for small protocols, fading with each 10x, floored. */
export function captureRatio(tvlUsd: number, model: ModelConstants): number {
  const logTvl = Math.log10(Math.max(tvlUsd, 1));
  const faded = model.capture_at_1m - model.capture_fade * (logTvl - 6);
  return Math.max(model.capture_floor, faded);
}

/** Every factor and the implied value one protocol earns under a model. */
export interface Score {
  implied: number;
  capture: number;
  base: number;
  growthPct: number;
  momentum: number;
  longevity: number;
  categoryMult: number;
  chainMult: number;
  age: number | null;
}

/** Score one protocol: the five factors, then their product rounded to whole dollars (at least 1). */
export function scoreProtocol(p: SnapshotProtocol, asOf: string, model: ModelConstants): Score {
  const age = ageDays(asOf, p.listed_at);
  const capture = captureRatio(p.tvl_usd, model);
  const base = p.tvl_usd * capture;

  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, finite(p.change_7d, 0)));
  const momentum = 1 + (growthPct / 100) * model.growth_weight;

  const ageForModel = age ?? model.unknown_age_days;
  const longevity = model.longevity_floor + (Math.min(Math.max(ageForModel, 0), model.longevity_days) / model.longevity_days) * model.longevity_range;

  const categoryMult = categoryFactor(p.category).mult;
  const chainMult = chainFactor(p.chains).mult;

  const implied = Math.max(1, Math.round(base * momentum * longevity * categoryMult * chainMult));
  return { implied, capture, base, growthPct, momentum, longevity, categoryMult, chainMult, age };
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
  note: string;
}

/** Gas expectations for the chain a plan runs on, grouped by how a chain prices execution. */
function gasFor(chain: string): GasProfile {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return { setup: '$6-15 of gas', weekly: '$3-6 of gas', note: 'Ethereum L1 gas is the dominant cost; batch actions to save on it' };
  if (c === 'bitcoin') return { setup: '$2-5 of network fees', weekly: '$1-3 of fees', note: 'Bitcoin-layer fees rise with mempool load; act in quiet hours' };
  if (c === 'solana') return { setup: 'under $0.10 of fees', weekly: 'a few cents of fees', note: 'Solana fees are negligible, so frequent actions are cheap' };
  if (['arbitrum', 'base', 'optimism', 'linea', 'mantle', 'sonic', 'unichain', 'ink', 'scroll', 'blast', 'zksync era'].includes(c)) {
    return { setup: 'about $0.30 of gas', weekly: 'about $0.15 of gas', note: 'an L2 settles cheaply, so repeat actions barely cost' };
  }
  if (['bsc', 'binance', 'polygon', 'avalanche', 'tron', 'fantom', 'sui', 'ripple', 'stellar', 'algorand'].includes(c)) {
    return { setup: 'about $0.50 of gas', weekly: 'about $0.25 of gas', note: 'this chain settles for cents, so activity is cheap to keep up' };
  }
  return { setup: 'about $1 of gas', weekly: 'about $0.50 of gas', note: 'budget a little gas on a younger chain where routes can be thin' };
}

/** How much capital one position carries, scaled by how much the protocol already secures. */
function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 2_000_000_000) return 300;
  if (tvlUsd >= 500_000_000) return 200;
  if (tvlUsd >= 100_000_000) return 150;
  if (tvlUsd >= 25_000_000) return 100;
  return 50;
}

/** How long to hold, by age: a younger protocol gets a longer qualifying window before any launch. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 540) return 45;
  return 30;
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
  const money = `$${capital}`;
  const spend = `${money} of capital and ${gas.setup}`;

  if (c.includes('chain') || c.includes('rollup')) {
    return [
      { text: `Bridge ${money} onto ${name} and use two or three of its native apps (a swap, a lend, a mint) so the chain counts you as a real user, not just a bridger.`, cost: spend, time: '30-45 minutes' },
      { text: `Keep a small balance live on ${name} and transact every week; chains weight sustained native activity over a one-off bridge.`, cost: gas.weekly, time: '10 minutes a week' },
    ];
  }
  if (c.includes('dex') || c.includes('amm')) {
    return [
      { text: `Provide ${money} of liquidity to ${name}'s deepest pool on ${chain}, pairing a stablecoin with the venue's main asset to earn swap fees and any LP points.`, cost: spend, time: '20 minutes' },
      { text: `Swap through ${name} yourself a few times so you log volume as a trader as well as an LP, and rebalance the range if the pool is concentrated.`, cost: gas.weekly, time: '10 minutes a week' },
    ];
  }
  if (c.includes('perp') || c.includes('derivative') || c.includes('option') || c.includes('futures')) {
    return [
      { text: `Deposit ${money} as margin on ${name} (${chain}) and open one small, fully hedged position, then close it, to log real trading volume without a directional bet.`, cost: spend, time: '25 minutes' },
      { text: `Repeat a small round-trip each week; perp venues rank farmers on cumulative volume and fees paid, not on balance left idle.`, cost: gas.weekly, time: '10 minutes a week' },
    ];
  }
  if (c.includes('lend') || c.includes('collateral') || c.includes('credit')) {
    return [
      { text: `Supply ${money} of a blue-chip stablecoin to ${name} on ${chain} and leave it earning, which registers you as an active lender.`, cost: spend, time: '15 minutes' },
      { text: `Borrow a small amount against that supply and keep health well clear of liquidation, so you count as a two-sided user rather than a passive depositor.`, cost: gas.weekly, time: '15 minutes to set up' },
    ];
  }
  if (c.includes('cdp')) {
    return [
      { text: `Deposit ${money} of collateral into ${name} on ${chain} and mint a modest amount of its stablecoin, opening a vault well above the liquidation ratio.`, cost: spend, time: '20 minutes' },
      { text: `Hold the mint open and repay only at the end; an open, healthy CDP is the position ${name} measures, not a quick mint-and-close.`, cost: gas.weekly, time: '5 minutes a week to check' },
    ];
  }
  if (c.includes('restak')) {
    return [
      { text: `Restake ${money} of the chain's staking asset or an existing LST through ${name} on ${chain}, and keep the restaking receipt token in the wallet.`, cost: spend, time: '20 minutes' },
      { text: `Leave the restake in place across the unbonding window; restaking layers reward duration, and early exits forfeit most of the accrued weight.`, cost: 'the position stays staked', time: `the unbonding period` },
    ];
  }
  if (c.includes('liquid staking') || c.includes('staking pool') || c.includes('staking')) {
    return [
      { text: `Stake ${money} of the chain's native asset into ${name}'s pool on ${chain} and hold the staked receipt token so the stake is attributable to your wallet.`, cost: spend, time: '15 minutes' },
      { text: `Use the receipt token in one more venue (as collateral or LP) to deepen your footprint while the base stake keeps earning.`, cost: gas.weekly, time: '15 minutes' },
    ];
  }
  if (c.includes('rwa') || c.includes('real world')) {
    return [
      { text: `Complete ${name}'s onboarding on ${chain} and subscribe ${money} into a tokenised yield product; some RWA venues require KYC, so budget time for approval.`, cost: `${spend}, plus any onboarding minimum`, time: '30 minutes to a few days for approval' },
      { text: `Hold the tokenised asset to maturity or across at least one coupon; RWA issuers weight held duration over quick subscriptions.`, cost: 'the principal stays subscribed', time: 'one coupon period or more' },
    ];
  }
  if (c.includes('basis')) {
    return [
      { text: `Deposit ${money} into ${name}'s basis or delta-neutral vault on ${chain}; it hedges spot against a perp, so hold through at least one full funding cycle.`, cost: spend, time: '20 minutes' },
      { text: `Leave the position across several funding windows and reinvest the yield, since basis vaults credit sustained capital, not a single epoch.`, cost: gas.weekly, time: '5 minutes a week to check' },
    ];
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('manager') || c.includes('vault') || c.includes('yield') || c.includes('farm') || c.includes('leveraged') || c.includes('index')) {
    return [
      { text: `Deposit ${money} into a ${name} vault on ${chain} and hold the vault shares; the share balance over time is the position these allocators reward.`, cost: spend, time: '15 minutes' },
      { text: `Add a second, smaller deposit into another ${name} strategy to widen your footprint, and let both auto-compound rather than withdrawing yield.`, cost: `about $${Math.round(capital / 2)} more and ${gas.weekly}`, time: '10 minutes' },
    ];
  }
  if (c.includes('payment')) {
    return [
      { text: `Route ${money} of liquidity through ${name} on ${chain} (open a channel or fund a payment balance) and keep it live, settling a few small payments to register activity.`, cost: spend, time: '30 minutes' },
      { text: `Keep the balance online and move funds weekly; payment rails weight routed volume and uptime over a dormant balance.`, cost: gas.weekly, time: '10 minutes a week' },
    ];
  }
  if (c.includes('stable')) {
    return [
      { text: `Mint or deposit ${money} of ${name}'s stable asset on ${chain} and put it to work in the protocol's own savings or pool so the balance is active, not idle.`, cost: spend, time: '20 minutes' },
      { text: `Hold the stable position and roll the yield back in each week; issuers weight sustained float over a mint that is redeemed at once.`, cost: gas.weekly, time: '5 minutes a week' },
    ];
  }
  if (c.includes('insurance')) {
    return [
      { text: `Underwrite ${money} into a ${name} cover pool on ${chain} rather than buying a one-off policy; staked underwriting capital is weighted far more than a single purchase.`, cost: spend, time: '25 minutes' },
      { text: `Keep the capital in the pool across a full cover term so it backs real policies and earns the premium flow.`, cost: 'the capital stays staked', time: 'one cover term' },
    ];
  }
  if (c.includes('governance')) {
    return [
      { text: `Lock or deposit ${money} into ${name} on ${chain} and cast at least one vote each epoch; governance layers reward participation, not a silent balance.`, cost: spend, time: '25 minutes' },
      { text: `Return each epoch to vote and, where it offers them, direct incentives; a consistent voting record is the signal ${name} tracks.`, cost: gas.weekly, time: '10 minutes an epoch' },
    ];
  }
  if (c.includes('cedefi')) {
    return [
      { text: `Deposit ${money} into ${name}'s managed strategy on ${chain}; a CeDeFi venue blends on-chain deposits with off-book execution, so expect an onboarding step.`, cost: spend, time: '25 minutes' },
      { text: `Hold across at least one settlement cycle and reinvest the yield, since the position's duration is what the venue credits.`, cost: gas.weekly, time: '5 minutes a week' },
    ];
  }
  return [
    { text: `Deposit ${money} into ${name}'s main product on ${chain} and keep the position open as your qualifying action, choosing its lowest-risk vault or market.`, cost: spend, time: '20 minutes' },
    { text: `Make one more interaction each week (a top-up, a claim or a vote) so your wallet reads as an active user across several snapshots.`, cost: gas.weekly, time: '10 minutes a week' },
  ];
}

/**
 * A protocol's whole farm plan: a fresh-wallet step, a fund-the-chain step, the category-specific core
 * actions, a hold step sized to the protocol's age, and a claim-safely step. Everything is derived from
 * the snapshot record (category, chains, TVL, age), so the plan is specific to the protocol without any
 * name being special-cased. Five to seven steps, each well inside the gate's 20-600 characters.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);

  const steps: FarmStep[] = [
    {
      text: `Open a fresh wallet used only for this farm and keep its seed phrase offline; a clean wallet keeps each protocol's activity attributable and your main funds out of reach.`,
      cost: 'free, plus a first top-up of gas',
      time: '5 minutes',
    },
    {
      text: `Fund the wallet on ${chain} with ${gas.setup} for the first actions, plus the stablecoins you will farm with. ${gas.note}.`,
      cost: gas.setup,
      time: '10-20 minutes including any bridge',
    },
    ...coreActions(p, capital, chain, gas),
    {
      text: `Hold the position for at least ${hold} days and make one qualifying action a week, so your wallet is counted in more than one snapshot of ${p.name}'s activity.`,
      cost: `the $${capital} stays at work, plus ${gas.weekly} a week`,
      time: `${hold} days`,
    },
    {
      text: `Before you unwind, open ${p.name}'s own rewards or points page and claim only from the link it publishes; never sign a claim from a message or a DM, and never pay to claim.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
  ];
  return steps;
}

/** One step as a single string: the action, then its cost and time, kept inside 20-600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596).trimEnd()}...`;
  if (s.trim().length < 20) s = `${s} Keep the position open and watch the protocol's own page.`;
  return s;
}

// ---------------------------------------------------------------- the board

/** The per-row record of how the model reached a number, carried in board.json for transparency. */
export interface RowModel {
  capture_ratio: number;
  base_usd: number;
  growth_pct: number;
  momentum: number;
  longevity: number;
  category_mult: number;
  chain_mult: number;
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
  capture_ratio: number;
  momentum: number;
  longevity: number;
  category_mult: number;
  chain_mult: number;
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
  rows: RadarRow[];
  live: LiveRow[];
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
 * the same model and the rows are ranked by implied value, strongest first.
 */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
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
    const s = scoreProtocol(p, snapshot.as_of, model);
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
      capture_ratio: round4(row.s.capture),
      base_usd: Math.round(row.s.base),
      growth_pct: round2(row.s.growthPct),
      momentum: round4(row.s.momentum),
      longevity: round4(row.s.longevity),
      category_mult: row.s.categoryMult,
      chain_mult: row.s.chainMult,
    },
    farm_steps: farmSteps(row.p, row.s.age).map(stepText),
  }));
}

/** The live-token protocols, by market cap, for the dashboard's reference view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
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
    capture_ratio: row.model.capture_ratio,
    momentum: row.model.momentum,
    longevity: row.model.longevity,
    category_mult: row.model.category_mult,
    chain_mult: row.model.chain_mult,
  };
}

/** Build the board and everything the dashboard renders from one snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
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
    rows: board.map(radarRow),
    live,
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











