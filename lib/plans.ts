// Token Radar v3 — farm plan module.
//
// Everything a farmer needs per ranked protocol, all derived from the snapshot:
// a capital tier from the protocol's own TVL, a hold window from its age, a gas
// estimate for its first chain, the full cost stack (setup, weekly check-ins,
// opportunity cost at the model's stated yearly rate, one exit), the expected
// value implied by the fitted model and the launch odds, and nine dated steps a
// person can follow. The verdict line states net dollars, net per hands-on hour
// and the wallet share at which the plan breaks even.
//
// This file is imported by lib/model.ts; it reads the model's stated constants
// (MODEL) and the shared row types but owns the whole farm surface itself.

import { MODEL } from "./model.ts";
import type { FarmEconomics, LaunchOdds, SnapshotProtocol } from "./model.ts";

/** One dated line of a farm plan: when, what, what it costs, how long, how many transactions. */
export interface FarmStep {
  day: string;
  text: string;
  cost: string;
  time: string;
  tx: string;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const usd = (n: number): string => `$${Math.round(n).toLocaleString("en-US")}`;

/** Capital one position needs, tiered on the protocol's TVL: deeper protocols justify more, thin ones stay small. */
function stakeFor(p: SnapshotProtocol): number {
  const tvl = p.tvl_usd;
  if (tvl >= 5_000_000_000) return 300;
  if (tvl >= 1_000_000_000) return 200;
  if (tvl >= 100_000_000) return 100;
  return 50;
}

/** Days the position must stay open to count in more than one snapshot window; younger protocols earn a longer window. */
function holdFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 200) return 60;
  if (age < 400) return 45;
  return 30;
}

/** A stated gas estimate per chain family, in dollars, for one setup transaction. */
function gasEstimate(chain: string): number {
  const c = chain.toLowerCase();
  if (c.includes("ethereum") || c.includes("arb") || c.includes("optimism")) return 9;
  if (c.includes("base")) return 0.4;
  if (c.includes("bsc") || c.includes("bnb") || c.includes("polygon")) return 1.2;
  if (c.includes("solana") || c.includes("sui") || c.includes("aptos")) return 0.15;
  if (c.includes("bitcoin")) return 4;
  return 0.6;
}

/**
 * The plan's full economics: setup gas on the protocol's first chain, weekly
 * check-in gas across the hold, opportunity cost on the stake at the model's
 * yearly rate, one exit — weighed against expected value (implied value times
 * launch propensity times the stated farmer share). Returns dollars, hours,
 * the cover multiple, net per hour and the break-even wallet share.
 */
export function farmEconomics(p: SnapshotProtocol, age: number | null, implied: number, odds: LaunchOdds): FarmEconomics {
  const capital = stakeFor(p);
  const hold = holdFor(age);
  const chain = p.chains.length > 0 ? p.chains[0]! : "its main chain";
  const gas = gasEstimate(chain);
  const setup = round2(gas * 2);
  const weeks = Math.ceil(hold / 7);
  const weekly = round2(gas * weeks);
  const opportunity = round2(capital * (MODEL.opportunity_cost_pct_year / 100) * (hold / 365));
  const exit = round2(gas);
  const total = round2(setup + weekly + opportunity + exit);
  const hours = round2(0.5 + weeks * 0.17 + 0.5);
  const expected = Math.round(implied * odds.propensity * (MODEL.farmer_share_pct / 100));
  const net = expected - total;
  const cover = total > 0 ? Math.round((expected / total) * 10) / 10 : 0;
  const base = implied * odds.propensity;
  const breakeven = base > 0 ? Math.round((total / base) * 100 * 1e6) / 1e6 : 0;
  const verdict =
    cover >= 10
      ? `Strong candidate: expected value covers the whole cost stack about ${cover}x.`
      : cover >= 3
        ? `Worth farming at the stated size: expected value covers costs about ${cover}x.`
        : cover >= 1
          ? `Thin margin: expected value roughly matches costs (${cover}x); only if the wallet is already warm on this chain.`
          : `Not worth the gas: expected value covers only ${cover}x of the cost stack; watch for a cheaper entry.`;
  return {
    capital_usd: capital,
    setup_gas_usd: setup,
    weekly_gas_usd: weekly,
    hold_days: hold,
    opportunity_usd: opportunity,
    exit_usd: exit,
    total_cost_usd: total,
    hours,
    expected_value_usd: expected,
    net_usd: Math.round(net),
    net_per_hour_usd: Math.round(net / Math.max(hours, 0.1)),
    breakeven_share_pct: breakeven,
    cover_x: cover,
    verdict,
  };
}

/** The single action that qualifies a wallet on this protocol, phrased for its category. */
function primaryAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? "").toLowerCase();
  const n = p.name;
  if (c.includes("lend") || c.includes("cdp") || c.includes("collateral")) return `Deposit ${usd(capital)} of USDC as supply on ${n} via ${chain}, then leave the position open.`;
  if (c.includes("dex") || c.includes("yield") || c.includes("leveraged") || c.includes("farm")) return `Add ${usd(capital)} of liquidity to ${n}'s main pool on ${chain} and keep the LP position.`;
  if (c.includes("bridge")) return `Bridge ${usd(capital)} of USDC to ${chain} through ${n} and put the bridged funds to work in its app.`;
  if (c.includes("staking") || c.includes("restak")) return `Stake ${usd(capital)} of the chain asset through ${n} and hold the staking receipt.`;
  if (c.includes("perpetual") || c.includes("derivative")) return `Post ${usd(capital)} of USDC as margin on ${n} and keep one small position open.`;
  if (c.includes("prediction")) return `Fund ${usd(capital)} on ${n} and keep one prediction-market position open.`;
  if (c.includes("curator") || c.includes("allocator")) return `Deposit ${usd(capital)} into a ${n} vault on ${chain} and hold the vault shares.`;
  if (c.includes("stable")) return `Mint or supply ${usd(capital)} of the stable asset through ${n} on ${chain}.`;
  if (c.includes("rwa")) return `Mint ${usd(capital)} of ${n}'s yield asset on ${chain} and hold it.`;
  if (c.includes("insurance")) return `Purchase ${usd(capital)} of cover from ${n} on ${chain} and keep the policy active.`;
  return `Deposit ${usd(capital)} of USDC into ${n} on ${chain} and keep the position open.`;
}

/**
 * Nine dated steps for one protocol: setup on a fresh wallet, the qualifying
 * action, weekly check-ins across the hold, a mid-hold review, the exit and the
 * costed verdict. Every step lands inside the gate's 20-600 character bound.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, econ: FarmEconomics): FarmStep[] {
  void age;
  const chain = p.chains.length > 0 ? p.chains[0]! : "its main chain";
  const stake = econ.capital_usd;
  const hold = econ.hold_days;
  const weeks = Math.ceil(hold / 7);
  const midway = Math.floor(hold / 2);
  const exitCost = `about ${usd(econ.exit_usd)} of gas`;
  return [
    {
      day: "Day 0",
      text: `Create a fresh wallet used only for this farm; write the seed phrase on paper, keep it offline, and fund the wallet on ${chain}.`,
      cost: "under $3 of gas",
      time: "5 minutes",
      tx: "1 funding transfer",
    },
    {
      day: "Day 0",
      text: primaryAction(p, stake, chain),
      cost: `${usd(stake)} capital plus about ${usd(econ.setup_gas_usd)} of setup gas`,
      time: "15 minutes",
      tx: "2 (approve and deposit)",
    },
    {
      day: "Day 1",
      text: `Open ${p.name} again and confirm the position appears in its app; save a screenshot with the wallet address, date and amounts in the filename.`,
      cost: "no fee to verify",
      time: "5 minutes",
      tx: "0",
    },
    {
      day: `Days 7-${hold}`,
      text: `Once each week, repeat a small qualifying action on ${p.name} (deposit, swap, borrow or vote), varying the weekday and size so the activity does not look scripted.`,
      cost: `about ${usd(econ.weekly_gas_usd)} of gas over the whole hold`,
      time: "10 minutes a week",
      tx: `${weeks} (one per week)`,
    },
    {
      day: `Day ${midway}`,
      text: `Mid-hold review: check the position still counts, top it back up to ${usd(stake)} if yield moved it, and read ${p.name}'s own points or rewards page for the current rules.`,
      cost: "about one weekly gas fee",
      time: "10 minutes",
      tx: "1 if a top-up is needed",
    },
    {
      day: `Day ${hold}`,
      text: `Let the position run to day ${hold} so the activity spans more than one snapshot window; do not exit early on a rumoured airdrop date.`,
      cost: `${usd(stake)} stays deployed; opportunity cost about ${usd(econ.opportunity_usd)} at ${MODEL.opportunity_cost_pct_year}% a year`,
      time: `${hold} days`,
      tx: "0",
    },
    {
      day: `Day ${hold}+`,
      text: `Before leaving, open ${p.name}'s official points or rewards page and claim only through the link it publishes; never pay a third party to claim for you.`,
      cost: "no fee to check",
      time: "10 minutes",
      tx: "1 claim if eligible",
    },
    {
      day: `Day ${hold}+`,
      text: `Withdraw in one transaction back to the funding wallet and record the final balance against the ${usd(stake)} start.`,
      cost: exitCost,
      time: "5 minutes",
      tx: "1 withdrawal",
    },
    {
      day: "Verdict",
      text: `${econ.verdict} Net ${usd(econ.net_usd)} across about ${econ.hours} hands-on hours (${usd(econ.net_per_hour_usd)}/hour): ${usd(econ.total_cost_usd)} of costs against ${usd(econ.expected_value_usd)} expected for one qualifying wallet at the stated ${MODEL.farmer_share_pct}% launch share and these launch odds; the plan breaks even at a ${econ.breakeven_share_pct}% share. Keep every transaction hash so the run can be repeated or unwound.`,
      cost: `${usd(econ.total_cost_usd)} all-in`,
      time: "5 minutes to log",
      tx: "0",
    },
  ];
}

/** Render one step as the single 20-600 character string board.json and the gate carry. */
export function stepText(step: FarmStep): string {
  let s = `${step.day}: ${step.text} Cost: ${step.cost}. Time: ${step.time}. Transactions: ${step.tx}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Keep the position and revisit the protocol's own page.`;
  return s;
}
