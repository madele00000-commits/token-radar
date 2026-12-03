// Token Radar - the dashboard. It reads window.RADAR (written to ../data.js by main.ts from the sealed
// snapshot) and renders a ranked board of pre-token protocols, filter chips, sortable columns and a
// detail drawer per protocol. No network: every byte it draws is already in data.js.
//
// ====================================================================================================
// THE VALUE MODEL, RE-DERIVED ON THIS PAGE
// ====================================================================================================
// impliedOf() recomputes each protocol's implied value here, from that row's own snapshot figures and
// from comparable multiples the page derives itself (compStats + compFor) from the tokened protocols in
// window.RADAR.comps. Nothing about the value is read back from the board; the page rebuilds it, then
// checks its number against the one board.json carries, so the screenshots and this code agree by
// construction. The model is:
//
//   implied = round( TVL  x  compMultiple  x  momentum  x  scarcity )
//
//   compMultiple  the MEDIAN mcap/TVL of comparable protocols whose token already trades, taken from
//                 this snapshot. Comp-set methodology (compFor): a protocol takes the median of its own
//                 DefiLlama category when that category has at least model.min_exact tokened comps; else
//                 the median of its coarse business group (categoryGroup) when the group has at least
//                 model.min_group; else the whole-universe median. Each comp's ratio was clamped to the
//                 model's band before pooling, so one freak listing cannot move a median. This is the
//                 one factor the market sets, applied to a protocol that has no token yet.
//   momentum      1 +/- a bounded read of seven-day TVL growth (momentumFactor).
//   scarcity      a saturating premium for how long the protocol has run with no token (scarcityFactor).
//
// The farm plan in the drawer is built by farmSteps() from each protocol's category and chain, never
// from a list of protocol names, so two protocols of a kind get the same shape of plan with their own
// capital, gas and timing figures.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.rows) return;
  var M = DATA.model;
  var app = document.getElementById('app');

  var state = { q: '', view: 'board', scope: 'all', chain: 'all', cat: 'all', sort: 'implied', dir: -1, sel: null };

  // ---- formatting ------------------------------------------------------
  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function age(d) {
    if (d === null || d === undefined) return 'unlisted';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(d)) + 'd';
  }
  function mult(x) { return x.toFixed(2) + 'x'; }
  function initials(name) {
    var parts = String(name).replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2);
    return (parts[0][0] || '') + (parts[1][0] || '');
  }

  // ---- comp set, re-derived from window.RADAR.comps --------------------
  // The coarse business bucket a DefiLlama category belongs to. Identical, by design, to categoryGroup
  // in lib/model.ts, so the page pools comps exactly as the board did. The first match wins.
  function categoryGroup(category) {
    var c = (category || '').toLowerCase();
    if (!c) return 'Other';
    if (/\b(bridge|cross[ -]?chain)\b/.test(c)) return 'Bridge';
    if (c.indexOf('chain') >= 0 || c.indexOf('rollup') >= 0) return 'Chain / infra';
    if (c.indexOf('dex') >= 0 || c.indexOf('amm') >= 0) return 'DEX / AMM';
    if (c.indexOf('deriv') >= 0 || c.indexOf('perp') >= 0 || c.indexOf('option') >= 0 || c.indexOf('future') >= 0 || c.indexOf('prediction') >= 0) return 'Derivatives';
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0 || c.indexOf('credit') >= 0 || c.indexOf('dor') >= 0 || c.indexOf('rwa') >= 0 || c.indexOf('real world') >= 0) return 'Credit / RWA';
    if (c.indexOf('restak') >= 0 || c.indexOf('staking') >= 0 || c.indexOf('staked') >= 0) return 'Staking';
    if (c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0 || c.indexOf('aggregator') >= 0 || c.indexOf('leveraged') >= 0 || c.indexOf('vault') >= 0 || c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('manager') >= 0 || c.indexOf('index') >= 0 || c.indexOf('locker') >= 0) return 'Yield / vaults';
    if (c.indexOf('stable') >= 0 || c.indexOf('payment') >= 0 || c.indexOf('basis') >= 0 || c.indexOf('cedefi') >= 0 || c.indexOf('privacy') >= 0) return 'Stablecoin / payments';
    return 'Other';
  }
  function median(xs) {
    if (!xs.length) return NaN;
    var s = xs.slice().sort(function (a, b) { return a - b; });
    var mid = s.length >> 1;
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }
  function round4(n) { return Math.round(n * 1e4) / 1e4; }
  // Pool every comp ratio by exact category, by group, and over the whole universe, once. The medians
  // are rounded to match lib/model.ts, so the implied value recomputed here equals board.json's.
  var COMP = (function () {
    var cats = {}, groups = {}, all = [];
    (DATA.comps || []).forEach(function (c) {
      (cats[c.category] = cats[c.category] || []).push(c.ratio);
      (groups[c.group] = groups[c.group] || []).push(c.ratio);
      all.push(c.ratio);
    });
    function stat(m) { var o = {}; Object.keys(m).forEach(function (k) { o[k] = { ratio: round4(median(m[k])), n: m[k].length }; }); return o; }
    return { cat: stat(cats), grp: stat(groups), global: { ratio: round4(median(all)), n: all.length } };
  })();
  // The comp multiple for a category, with the pool it came from, by the methodology above.
  function compFor(category) {
    var key = (category || '').toLowerCase();
    var ex = COMP.cat[key];
    if (ex && ex.n >= M.min_exact) return { ratio: ex.ratio, tier: 'category', label: category || 'uncategorised', n: ex.n };
    var g = categoryGroup(category);
    var gr = COMP.grp[g];
    if (gr && gr.n >= M.min_group) return { ratio: gr.ratio, tier: 'group', label: g, n: gr.n };
    return { ratio: COMP.global.ratio, tier: 'global', label: 'all tokened protocols', n: COMP.global.n };
  }
  function momentumFactor(g) {
    var x = Math.min(M.growth_cap, Math.max(M.growth_floor, g == null ? 0 : g));
    return 1 + (x / 100) * M.growth_weight;
  }
  function scarcityFactor(a) {
    var d = a == null ? M.unknown_age_days : a;
    return 1 + M.scarcity_max * Math.min(1, Math.max(0, d) / M.scarcity_days);
  }
  // The whole model in one place, from a row's raw figures to whole dollars, plus the parts a breakdown
  // needs: the comp base and the additive contribution of growth and of scarcity (they sum to implied).
  function impliedOf(row) {
    var comp = compFor(row.category);
    var base = row.tvl_usd * comp.ratio;
    var mom = momentumFactor(row.change_7d);
    var sc = scarcityFactor(row.age_days);
    var implied = Math.max(1, Math.round(base * mom * sc));
    var growthPart = base * (mom - 1);
    var scarcePart = base * mom * (sc - 1);
    return { implied: implied, comp: comp, base: base, momentum: mom, scarcity: sc, growthPart: growthPart, scarcePart: scarcePart };
  }
  function impliedCol(row) { return impliedOf(row).comp.ratio; }

  // ---- the farm plan, built from category + chain (never a name) -------
  function gasFor(chain) {
    var c = chain.toLowerCase();
    if (c === 'ethereum') return { setup: '~$6-15 gas', weekly: '~$3-6 gas', budget: '$40-90 in gas over the month', note: 'Ethereum L1 gas dominates the cost, so batch actions and act in quiet hours' };
    if (c === 'bitcoin') return { setup: '~$2-5 fees', weekly: '~$1-3 fees', budget: '$15-35 in fees over the month', note: 'Bitcoin-layer fees rise with mempool load; act when it is quiet' };
    if (c === 'solana') return { setup: '<$0.10 fees', weekly: 'a few cents', budget: 'under $1 in fees over the month', note: 'Solana fees are negligible, so frequent actions are cheap' };
    if (['arbitrum', 'base', 'optimism', 'linea', 'mantle', 'sonic', 'unichain', 'ink', 'scroll', 'blast', 'zksync era', 'starknet'].indexOf(c) >= 0) return { setup: '~$0.30 gas', weekly: '~$0.15 gas', budget: '$3-8 in gas over the month', note: 'an L2 settles cheaply, so repeat actions barely cost' };
    if (['bsc', 'binance', 'polygon', 'avalanche', 'tron', 'fantom', 'sui', 'ripple', 'stellar', 'algorand', 'aptos', 'ton'].indexOf(c) >= 0) return { setup: '~$0.50 gas', weekly: '~$0.25 gas', budget: '$4-10 in gas over the month', note: 'this chain settles for cents, so activity is cheap to keep up' };
    return { setup: '~$1 gas', weekly: '~$0.50 gas', budget: '$8-20 in gas over the month', note: 'budget a little gas on a younger chain where routes can be thin' };
  }
  function capitalFor(tvl) {
    if (tvl >= 2e9) return 300;
    if (tvl >= 5e8) return 200;
    if (tvl >= 1e8) return 150;
    if (tvl >= 2.5e7) return 100;
    return 50;
  }
  function holdWeeksFor(a) {
    if (a == null) return 6;
    if (a < 180) return 8;
    if (a < 540) return 6;
    return 4;
  }
  // The one or two category-specific actions at the heart of a plan. Same shape as lib/model.ts.
  function coreActions(p, cap, chain, gas) {
    var c = (p.category || '').toLowerCase();
    var n = p.name, money = '~$' + cap, spend = money + ' capital + ' + gas.setup;
    function has() { for (var i = 0; i < arguments.length; i++) if (c.indexOf(arguments[i]) >= 0) return true; return false; }
    if (has('chain', 'rollup')) return [
      { act: 'Bridge ' + money + ' of USDC onto ' + n + ' and spread it across two or three of its native apps (a swap, a lend, a mint) so the chain counts you as a real user, not a one-off bridger.', cost: spend, time: '30-45 min' },
      { act: 'Transact on ' + n + ' at least 3 times a week (swap, send, mint) to keep a live footprint; chains weight sustained native activity far above a single bridge.', cost: gas.weekly, time: '10 min a week' }];
    if (has('dex', 'amm')) return [
      { act: 'Provide ' + money + " of liquidity to " + n + "'s deepest pool on " + chain + ', pairing a stablecoin with the venue main asset to earn swap fees plus any LP points or veTokens.', cost: spend, time: '20 min' },
      { act: 'Swap through ' + n + ' yourself 3-5 times a week so you log trader volume as well as LP depth, and re-centre the range if the pool is concentrated.', cost: gas.weekly, time: '10 min a week' }];
    if (has('perp', 'deriv', 'option', 'future', 'prediction')) return [
      { act: 'Deposit ' + money + ' as margin on ' + n + ' (' + chain + ') and open one small, fully hedged position (long one venue, short another), then close it, logging real volume with no directional bet.', cost: spend, time: '25 min' },
      { act: 'Repeat 2-3 small round-trips a week; perp and options venues rank farmers on cumulative notional volume and fees paid, not on idle balance.', cost: gas.weekly, time: '15 min a week' }];
    if (has('lend', 'collateral', 'credit', 'dor')) return [
      { act: 'Supply ' + money + ' of a blue-chip stablecoin to ' + n + ' on ' + chain + ', which registers you as an active lender earning the supply APY.', cost: spend, time: '15 min' },
      { act: 'Borrow ~40% of your supply against it and keep health well clear of liquidation, running a small supply-borrow loop so you count as a two-sided user, not a passive depositor.', cost: gas.weekly, time: '20 min to set up' }];
    if (has('cdp')) return [
      { act: 'Deposit ' + money + ' of collateral into ' + n + ' on ' + chain + ' and mint a modest amount of its stablecoin, opening a vault well above the liquidation ratio (aim for 250%+).', cost: spend, time: '20 min' },
      { act: 'Hold the mint open and repay only at the end; an open, healthy CDP over several weeks is the position ' + n + ' measures, not a quick mint-and-close.', cost: gas.weekly, time: '5 min a week' }];
    if (has('restak')) return [
      { act: 'Restake ' + money + " of the chain staking asset or an existing LST through " + n + ' on ' + chain + ', and keep the restaking receipt token in the farm wallet.', cost: spend, time: '20 min' },
      { act: 'Leave the restake across the full unbonding window; restaking layers reward duration, and an early exit forfeits most of the accrued points.', cost: 'stays staked', time: 'the unbonding period' }];
    if (has('staking', 'staked')) return [
      { act: 'Stake ' + money + " of the chain native asset into " + n + "'s pool on " + chain + ' and hold the staked receipt token so the stake is attributable to your wallet.', cost: spend, time: '15 min' },
      { act: 'Put the receipt token to work in one more venue (as collateral or LP) to deepen your footprint while the base stake keeps earning.', cost: gas.weekly, time: '15 min' }];
    if (has('rwa', 'real world')) return [
      { act: 'Complete ' + n + "'s onboarding on " + chain + ' and subscribe ' + money + ' into a tokenised yield product; many RWA venues require KYC, so budget time for approval before capital clears.', cost: spend + ', plus any minimum', time: '30 min, then days to clear' },
      { act: 'Hold the tokenised asset to maturity or across at least one coupon; RWA issuers weight held duration over quick subscriptions.', cost: 'principal stays subscribed', time: 'one coupon period or more' }];
    if (has('basis')) return [
      { act: 'Deposit ' + money + " into " + n + "'s basis or delta-neutral vault on " + chain + '; it hedges spot against a perp, so hold through at least one full funding cycle rather than a single epoch.', cost: spend, time: '20 min' },
      { act: 'Leave the position across several funding windows and reinvest the yield; basis vaults credit sustained capital, not a one-day deposit.', cost: gas.weekly, time: '5 min a week' }];
    if (has('curator', 'allocator', 'manager', 'vault', 'yield', 'farm', 'leveraged', 'index', 'aggregator', 'locker')) return [
      { act: 'Deposit ' + money + ' into a ' + n + ' vault on ' + chain + ' and hold the vault shares; the share balance held over time is the position these allocators reward.', cost: spend, time: '15 min' },
      { act: 'Add a second, smaller deposit into another ' + n + ' strategy to widen your footprint, and let both auto-compound rather than withdrawing the yield each week.', cost: '~$' + Math.round(cap / 2) + ' more + ' + gas.weekly, time: '10 min' }];
    if (has('payment')) return [
      { act: 'Route ' + money + ' of liquidity through ' + n + ' on ' + chain + ' (open a channel or fund a payment balance) and keep it live, settling a few small payments to register activity.', cost: spend, time: '30 min' },
      { act: 'Keep the balance online and move funds at least weekly; payment rails weight routed volume and uptime over a dormant balance.', cost: gas.weekly, time: '10 min a week' }];
    if (has('stable')) return [
      { act: 'Mint or deposit ' + money + ' of ' + n + "'s stable asset on " + chain + ' and put it to work in the protocol own savings vault or pool so the balance is active, not idle.', cost: spend, time: '20 min' },
      { act: 'Hold the stable position and roll the yield back in each week; issuers weight sustained float over a mint that is redeemed at once.', cost: gas.weekly, time: '5 min a week' }];
    if (has('insurance')) return [
      { act: 'Underwrite ' + money + ' into a ' + n + ' cover pool on ' + chain + ' rather than buying a one-off policy; staked underwriting capital is weighted far more than a single purchase.', cost: spend, time: '25 min' },
      { act: 'Keep the capital in the pool across a full cover term so it backs real policies and earns the premium flow.', cost: 'stays staked', time: 'one cover term' }];
    if (has('governance')) return [
      { act: 'Lock or deposit ' + money + ' into ' + n + ' on ' + chain + ' and cast at least one vote each epoch; governance layers reward participation, not a silent balance.', cost: spend, time: '25 min' },
      { act: 'Return each epoch to vote and, where it offers them, direct incentives; a consistent voting record is the signal ' + n + ' tracks.', cost: gas.weekly, time: '10 min an epoch' }];
    if (has('cedefi')) return [
      { act: 'Deposit ' + money + " into " + n + "'s managed strategy on " + chain + '; a CeDeFi venue blends on-chain deposits with off-book execution, so expect a short onboarding step.', cost: spend, time: '25 min' },
      { act: 'Hold across at least one settlement cycle and reinvest the yield, since the position duration is what the venue credits.', cost: gas.weekly, time: '5 min a week' }];
    return [
      { act: 'Deposit ' + money + " into " + n + "'s main product on " + chain + ' and keep the position open as your qualifying action, choosing its lowest-risk vault or market.', cost: spend, time: '20 min' },
      { act: 'Make one more interaction each week (a top-up, a claim or a vote) so your wallet reads as an active user across several weekly snapshots.', cost: gas.weekly, time: '10 min a week' }];
  }
  function farmSteps(p) {
    var chain = p.chains && p.chains.length ? p.chains[0] : 'its main chain';
    var cap = capitalFor(p.tvl_usd), weeks = holdWeeksFor(p.age_days), gas = gasFor(chain);
    var out = [
      { act: 'Open a fresh wallet used only for this farm and keep its seed phrase offline; a clean wallet keeps each protocol activity attributable to you and your main funds out of reach.', cost: 'free, plus a first gas top-up', time: '5 min' },
      { act: 'Fund the wallet on ' + chain + ' with ' + gas.setup + ' for the first actions, plus the stablecoins you will farm with. ' + gas.note + '.', cost: gas.setup, time: '10-20 min incl. any bridge' }
    ];
    out = out.concat(coreActions(p, cap, chain, gas));
    out.push({ act: 'Hold the position for about ' + weeks + ' weeks and make at least one qualifying action each week, so your wallet is counted across several weekly snapshots of ' + p.name + ' activity.', cost: '~$' + cap + ' stays at work; budget ' + gas.budget, time: weeks + ' weeks' });
    out.push({ act: 'Before you unwind, open ' + p.name + ' own rewards or points page and claim only from the link it publishes; never sign a claim from a DM, and never pay to claim.', cost: 'no fee to check; never pay to claim', time: '10 min' });
    return out;
  }

  // ---- tiny DOM builder -----------------------------------------------
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) node.appendChild(x); });
      else node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
  }
  function svgSearch() {
    var span = el('span', { 'aria-hidden': 'true' });
    span.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"></circle><line x1="16.5" y1="16.5" x2="21" y2="21"></line></svg>';
    return span;
  }

  // ---- derived chain and category vocab -------------------------------
  var CHAIN_CHIPS = ['Ethereum', 'Solana', 'Bitcoin', 'Base', 'Arbitrum'];
  function categories() {
    var set = {};
    DATA.rows.forEach(function (r) { set[r.category || 'Other'] = 1; });
    return Object.keys(set).sort();
  }

  // ---- filter + sort ---------------------------------------------------
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.scope === 'wl' && !r.in_watchlist) return false;
      if (state.scope === 'early' && r.in_watchlist) return false;
      if (state.cat !== 'all' && (r.category || 'Other') !== state.cat) return false;
      if (state.chain !== 'all' && !(r.chains || []).some(function (c) { return c.toLowerCase() === state.chain.toLowerCase(); })) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function sortRows(list) {
    var k = state.sort, d = state.dir;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (k === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (k === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (k === 'growth') { av = a.change_7d == null ? -1e9 : a.change_7d; bv = b.change_7d == null ? -1e9 : b.change_7d; }
      else if (k === 'age') { av = a.age_days == null ? 1e9 : a.age_days; bv = b.age_days == null ? 1e9 : b.age_days; }
      else if (k === 'comp') { av = impliedCol(a); bv = impliedCol(b); }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -d;
      if (av > bv) return d;
      return a.rank - b.rank;
    });
  }

  // ---- url state (so a filtered or opened view is linkable + shootable)-
  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var p = new URLSearchParams(h);
    if (p.get('q')) state.q = p.get('q');
    if (p.get('view')) state.view = p.get('view');
    if (p.get('scope')) state.scope = p.get('scope');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('cat')) state.cat = p.get('cat');
    if (p.get('sort')) state.sort = p.get('sort');
    if (p.get('dir')) state.dir = p.get('dir') === 'asc' ? 1 : -1;
    if (p.get('p')) state.sel = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.view !== 'board') p.set('view', state.view);
    if (state.scope !== 'all') p.set('scope', state.scope);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.cat !== 'all') p.set('cat', state.cat);
    if (state.sort !== 'implied') { p.set('sort', state.sort); p.set('dir', state.dir === 1 ? 'asc' : 'desc'); }
    if (state.sel) p.set('p', state.sel);
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname);
  }

  // ---- chrome: topbar + hero ------------------------------------------
  function topbar() {
    return el('header', { class: 'topbar' },
      el('div', { class: 'brand' },
        el('div', { class: 'logo' }, el('i')),
        el('div', { class: 'wordmark' }, el('b', { text: 'TOKEN RADAR' }), el('span', { text: 'pre-token launch board' }))
      ),
      el('div', { class: 'topmeta' },
        el('span', { class: 'pill' }, el('span', { class: 'dot' }), 'Snapshot ' + DATA.as_of),
        el('span', { class: 'pill', text: 'DefiLlama index' }),
        el('span', { class: 'pill', text: 'Model ' + DATA.model_version })
      )
    );
  }
  function hero() {
    var floorM = Math.round(DATA.floor_usd / 1e6);
    return el('section', { class: 'hero' },
      el('div', { class: 'hero-copy' },
        el('h1', null, 'Which protocols without a token are ', el('span', { class: 'em', text: 'worth farming' }), ' now'),
        el('p', { text: 'Every watchlist protocol (TVL at or above $' + floorM + 'M, no token on record) plus the strongest ' + DATA.early_size + ' earlier discoveries, each ranked by an implied token value built from its TVL, the median mcap/TVL of its already-tokened peers in this snapshot, its 7-day growth and how long it has run with no token. An estimate, never a price.' })
      ),
      el('div', { class: 'stats' },
        el('div', { class: 'stat good' }, el('b', { text: DATA.watchlist_size + '/' + DATA.watchlist_size }), el('span', { text: 'watchlist covered' })),
        el('div', { class: 'stat' }, el('b', { text: String(DATA.board_size) }), el('span', { text: 'pre-token rows' })),
        el('div', { class: 'stat' }, el('b', { text: String(DATA.early_size) }), el('span', { text: 'early discoveries' })),
        el('div', { class: 'stat' }, el('b', { text: String(DATA.comp_universe) }), el('span', { text: 'live comps priced' }))
      )
    );
  }

  // ---- toolbar: search + chips + category -----------------------------
  function chip(label, active, onClick, tag) {
    return el('button', { class: 'chip', type: 'button', 'aria-pressed': active ? 'true' : 'false', onclick: onClick },
      label, tag ? el('span', { class: 'tag', text: tag }) : null);
  }
  function toolbar() {
    var search = el('input', { type: 'search', value: state.q, placeholder: 'Search name, chain or category', 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });

    var viewChips = el('div', { class: 'chip-group', role: 'group', 'aria-label': 'Token status' },
      chip('Pre-token', state.view === 'board', function () { state.view = 'board'; state.sel = null; writeHash(); render(); }, String(DATA.board_size)),
      chip('Trading', state.view === 'live', function () { state.view = 'live'; state.sel = null; writeHash(); render(); }, String(DATA.live_size))
    );

    var scopeChips = el('div', { class: 'chip-group', role: 'group', 'aria-label': 'Watchlist scope' },
      chip('All', state.scope === 'all', function () { state.scope = 'all'; writeHash(); render(); }),
      chip('Watchlist', state.scope === 'wl', function () { state.scope = 'wl'; writeHash(); render(); }),
      chip('Discoveries', state.scope === 'early', function () { state.scope = 'early'; writeHash(); render(); })
    );

    var chainChips = el('div', { class: 'chip-group', role: 'group', 'aria-label': 'Chain' },
      [chip('All chains', state.chain === 'all', function () { state.chain = 'all'; writeHash(); render(); })].concat(
        CHAIN_CHIPS.map(function (c) { return chip(c, state.chain === c, function () { state.chain = state.chain === c ? 'all' : c; writeHash(); render(); }); })
      )
    );

    var sel = el('select', { class: 'cat', 'aria-label': 'Category' },
      [el('option', { value: 'all', text: 'All categories' })].concat(
        categories().map(function (c) { return el('option', { value: c, text: c, selected: c === state.cat ? 'selected' : null }); })
      )
    );
    sel.addEventListener('change', function () { state.cat = sel.value; writeHash(); render(); });

    var n = state.view === 'board' ? visibleRows().length : DATA.live.length;
    var reset = el('button', { class: 'btn-reset', type: 'button', text: 'Reset', onclick: function () { state.q = ''; state.scope = 'all'; state.chain = 'all'; state.cat = 'all'; writeHash(); render(); } });

    var kids = [el('div', { class: 'search' }, svgSearch(), search), viewChips];
    if (state.view === 'board') kids.push(scopeChips, chainChips, sel);
    kids.push(el('div', { class: 'spacer' }));
    kids.push(el('span', { class: 'count' }, el('b', { text: String(n) }), state.view === 'board' ? ' protocols' : ' live tokens'));
    kids.push(reset);
    return el('div', { class: 'toolbar', role: 'search' }, kids);
  }

  // ---- the board table -------------------------------------------------
  function sortTh(key, label, right) {
    var active = state.sort === key;
    return el('th', { scope: 'col', class: right ? 'r' : null },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; } writeHash(); render(); } },
        label, active ? el('span', { class: 'arw', text: state.dir < 0 ? '\u25bc' : '\u25b2' }) : null));
  }
  function protoCell(r) {
    return el('div', { class: 'proto' },
      el('div', { class: 'mono-badge', text: initials(r.name) }),
      el('div', { class: 'meta' },
        el('div', { class: 'nm' }, el('b', { text: r.name }), r.in_watchlist ? el('span', { class: 'badge-wl', text: 'WATCH' }) : null),
        el('div', { class: 'sub', text: (r.chains && r.chains.length ? r.chains.slice(0, 3).join(' / ') : 'unnamed chain') })
      )
    );
  }
  function boardTable() {
    var list = sortRows(visibleRows());
    var scroll = el('div', { class: 'board-scroll' });
    if (list.length === 0) {
      scroll.appendChild(el('div', { class: 'empty' },
        el('b', { text: 'No protocol matches these filters' }),
        el('p', { text: 'Clear the search or pick another chain or category.' }),
        el('button', { class: 'btn-reset', type: 'button', text: 'Reset filters', onclick: function () { state.q = ''; state.scope = 'all'; state.chain = 'all'; state.cat = 'all'; writeHash(); render(); } })
      ));
    } else {
      var max = list.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 1);
      var tbody = el('tbody');
      list.forEach(function (r) {
        var gclass = r.change_7d == null ? 'muted' : r.change_7d >= 0 ? 'pos' : 'neg';
        var w = Math.max(4, Math.round((r.implied_value_usd / max) * 100));
        var tr = el('tr', {
          'data-sel': state.sel === r.slug ? 'true' : 'false', tabindex: '0', role: 'button', 'aria-label': 'Open ' + r.name,
          onclick: function () { openDetail(r.slug); },
          onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
        },
          el('td', null, el('span', { class: 'rank' + (r.rank <= 3 ? ' top' : ''), text: String(r.rank) })),
          el('td', null, protoCell(r)),
          el('td', null, el('span', { class: 'cat-tag', text: r.category || 'Other' })),
          el('td', { class: 'r' }, el('span', { class: 'num', text: money(r.tvl_usd) })),
          el('td', { class: 'r' }, el('span', { class: 'num ' + gclass, text: pct(r.change_7d) })),
          el('td', { class: 'r' }, el('span', { class: 'num muted', text: age(r.age_days) })),
          el('td', { class: 'r' }, el('span', { class: 'num comp', text: mult(impliedCol(r)) })),
          el('td', null, el('div', { class: 'impl' },
            el('div', { class: 'track', 'aria-hidden': 'true' }, el('i', { style: 'width:' + w + '%' })),
            el('span', { class: 'val', text: money(r.implied_value_usd) })
          ))
        );
        tbody.appendChild(tr);
      });
      scroll.appendChild(el('table', null,
        el('thead', null, el('tr', null,
          sortTh('implied', '#'), sortTh('name', 'Protocol'),
          el('th', { scope: 'col', text: 'Category' }),
          sortTh('tvl', 'TVL', true), sortTh('growth', '7d', true), sortTh('age', 'Age', true),
          sortTh('comp', 'Comp x', true), sortTh('implied', 'Implied value', true)
        )),
        tbody
      ));
    }
    return el('section', { id: 'board', class: 'board' }, scroll, modelbar());
  }
  function modelbar() {
    return el('div', { class: 'modelbar' },
      el('span', { class: 'k', text: 'implied =' }),
      el('span', { class: 'f', text: 'round( TVL x comp_multiple(peer median mcap/TVL) x momentum(7d) x scarcity(age) )' }),
      el('span', { class: 'spacer', style: 'margin-left:auto' }),
      el('span', { text: 'select any row for its breakdown' })
    );
  }

  // ---- the live-token reference table ---------------------------------
  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', { tabindex: '-1' },
        el('td', null, el('span', { class: 'status live', text: 'live' })),
        el('td', null, protoCell(r)),
        el('td', null, el('span', { class: 'cat-tag', text: r.category || 'Other' })),
        el('td', { class: 'r' }, el('span', { class: 'num', text: money(r.tvl_usd) })),
        el('td', { class: 'r' }, el('span', { class: 'num ' + (r.change_7d != null && r.change_7d >= 0 ? 'pos' : 'neg'), text: pct(r.change_7d) })),
        el('td', { class: 'r' }, el('span', { class: 'num comp', text: r.mcap_tvl == null ? 'n/a' : mult(r.mcap_tvl) })),
        el('td', { class: 'r' }, el('span', { class: 'num', text: money(r.mcap_usd) }))
      ));
    });
    return el('section', { id: 'board', class: 'board' },
      el('div', { class: 'board-scroll' }, el('table', null,
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Token' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'Category' }),
          el('th', { scope: 'col', class: 'r', text: 'TVL' }), el('th', { scope: 'col', class: 'r', text: '7d' }), el('th', { scope: 'col', class: 'r', text: 'mcap/TVL' }), el('th', { scope: 'col', class: 'r', text: 'Market cap' })
        )),
        tbody
      )),
      el('div', { class: 'modelbar' }, el('span', { class: 'k', text: 'comp set' }), el('span', { text: 'These protocols already trade. Their mcap/TVL is a fact, and the median of each category here is the multiple the board applies to a pre-token peer of the same kind.' }))
    );
  }

  // ---- detail drawer ---------------------------------------------------
  var dialog = el('dialog', { class: 'detail', 'aria-label': 'Protocol detail' });
  dialog.addEventListener('close', function () { state.sel = null; writeHash(); paintSelection(); });
  dialog.addEventListener('cancel', function () { state.sel = null; writeHash(); });

  function factorRow(label, value, lo, hi, sub, warn) {
    var frac = Math.max(0, Math.min(1, (value - lo) / (hi - lo)));
    var bar = el('i', { style: 'width:' + Math.round(frac * 100) + '%' });
    if (warn && value < 1) bar.className = 'under';
    return el('div', { class: 'factor' },
      el('span', { class: 'lbl' }, label, sub ? el('em', { text: sub }) : null),
      el('span', { class: 'barwrap' }, bar),
      el('span', { class: 'fv', text: value.toFixed(2) + 'x' })
    );
  }
  // The stacked bar: what share of the implied value is the peer-comparable base, the scarcity premium
  // and the growth adjustment. The three contributions sum to the implied value (growth may be negative).
  function breakdownChart(row, f) {
    var implied = f.implied;
    var parts = [
      { k: 'TVL x peer comp', v: f.base, cls: 'seg-base' },
      { k: 'scarcity (age)', v: f.scarcePart, cls: 'seg-scar' },
      { k: 'momentum (7d)', v: f.growthPart, cls: f.growthPart >= 0 ? 'seg-grow' : 'seg-neg' }
    ];
    var bar = el('div', { class: 'stack', 'aria-hidden': 'true' });
    parts.forEach(function (p) {
      if (p.v <= 0) return;
      bar.appendChild(el('i', { class: p.cls, style: 'width:' + (p.v / implied * 100).toFixed(2) + '%' }));
    });
    var legend = el('div', { class: 'legend' }, parts.map(function (p) {
      return el('span', { class: 'lg ' + p.cls },
        el('i'),
        el('b', { text: (p.v >= 0 ? '' : '-') + Math.round(Math.abs(p.v) / implied * 100) + '%' }),
        ' ' + p.k);
    }));
    return el('div', { class: 'breakdown' }, bar, legend);
  }
  function openDetail(slug) {
    var row = null;
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) { row = DATA.rows[i]; break; }
    if (!row) return;
    state.sel = slug;
    writeHash();
    var f = impliedOf(row);
    var agrees = f.implied === row.implied_value_usd;
    var compSub = f.comp.tier === 'category' ? 'median of ' + f.comp.n + ' ' + f.comp.label + ' comps'
      : f.comp.tier === 'group' ? 'median of ' + f.comp.n + ' ' + f.comp.label + ' comps' : 'median of all ' + f.comp.n + ' tokened comps';

    var body = el('div', { class: 'drawer-body' });
    body.appendChild(el('div', { class: 'section' },
      el('div', { class: 'headline' }, el('span', { class: 'big', text: money(row.implied_value_usd) }), el('span', { class: 'cap', text: 'implied token value' })),
      el('div', { class: 'check' + (agrees ? ' ok' : '') }, el('span', { text: agrees ? '\u2713' : '!' }), el('span', { text: agrees ? 'Recomputed on this page from the snapshot figures and peer comps: identical to the board.' : 'Recomputed value ' + money(f.implied) + ' differs: the page data is stale.' }))
    ));
    body.appendChild(el('div', { class: 'section' },
      el('h3', { text: 'Snapshot figures' }),
      el('div', { class: 'grid2' },
        el('div', { class: 'kv' }, el('span', { text: 'TVL' }), el('b', { text: money(row.tvl_usd) })),
        el('div', { class: 'kv' }, el('span', { text: '7-day growth' }), el('b', { class: row.change_7d == null ? '' : row.change_7d >= 0 ? 'pos' : 'neg', text: pct(row.change_7d) })),
        el('div', { class: 'kv' }, el('span', { text: 'Age with no token' }), el('b', { text: age(row.age_days) })),
        el('div', { class: 'kv' }, el('span', { text: 'Listed' }), el('b', { text: row.listed_at || 'not on record' }))
      )
    ));
    body.appendChild(el('div', { class: 'section' },
      el('h3', { text: 'Value breakdown' }),
      breakdownChart(row, f)
    ));
    body.appendChild(el('div', { class: 'section' },
      el('h3', { text: 'The three factors' }),
      el('div', { class: 'factors' },
        factorRow('Comp multiple', f.comp.ratio, 0, Math.max(1, f.comp.ratio), compSub, false),
        factorRow('Momentum', f.momentum, 0.5, 1.6, '7-day TVL growth', true),
        factorRow('Scarcity', f.scarcity, 1, 1 + M.scarcity_max, 'age with no token', false)
      ),
      el('div', { class: 'formula' },
        el('span', { class: 'k', text: 'base ' }), '= TVL ' + money(row.tvl_usd) + ' x comp ' + f.comp.ratio.toFixed(3) + ' = ' + money(f.base),
        el('br'),
        el('span', { class: 'k', text: 'implied ' }), '= base x momentum ' + f.momentum.toFixed(3) + ' x scarcity ' + f.scarcity.toFixed(3),
        el('br'),
        '= ' + money(row.implied_value_usd)
      )
    ));
    var steps = farmSteps(row);
    body.appendChild(el('div', { class: 'section' },
      el('h3', { text: 'Farm plan - ' + steps.length + ' steps' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        return el('li', null,
          el('span', { class: 'act', text: s.act }),
          el('div', { class: 'ct' }, el('span', { class: 'cost', text: s.cost }), el('span', { class: 'time', text: s.time }))
        );
      }))
    ));
    body.appendChild(el('p', { class: 'disc', text: 'Implied value is this board model estimate of the market value ' + row.name + ' token might carry if it priced like its live peers, not a forecast that a token launches or a price it would trade at. Farm at your own risk; a protocol that records no token today may already have one its DefiLlama record does not carry.' }));

    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'drawer' },
      el('div', { class: 'drawer-head' },
        el('div', { class: 'drawer-top' },
          el('div', null,
            el('div', { class: 'drawer-rank', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + (row.in_watchlist ? '  -  watchlist' : '  -  discovery') }),
            el('h2', null, row.name, el('span', { class: 'cat-tag', text: row.category || 'Other' })),
            el('p', { class: 'sub', text: (row.chains && row.chains.length ? row.chains.join(', ') : 'unnamed chain') })
          ),
          el('button', { class: 'close', type: 'button', 'aria-label': 'Close', text: '\u2715', onclick: function () { dialog.close(); } })
        )
      ),
      body
    ));
    if (!dialog.open) { if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open', ''); }
    paintSelection();
  }
  function paintSelection() {
    var rows = app.querySelectorAll('tbody tr');
    for (var i = 0; i < rows.length; i++) rows[i].removeAttribute('data-sel');
    if (!state.sel) return;
    for (var j = 0; j < rows.length; j++) if (rows[j].getAttribute('aria-label') === 'Open ' + nameOf(state.sel)) rows[j].setAttribute('data-sel', 'true');
  }
  function nameOf(slug) { for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) return DATA.rows[i].name; return ''; }

  // ---- render + init ---------------------------------------------------
  function render() {
    app.textContent = '';
    app.appendChild(topbar());
    app.appendChild(hero());
    app.appendChild(toolbar());
    app.appendChild(state.view === 'board' ? boardTable() : liveTable());
    if (!dialog.isConnected) document.body.appendChild(dialog);
    app.setAttribute('aria-busy', 'false');
    if (state.view === 'board' && state.sel) {
      var present = false;
      for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === state.sel) { present = true; break; }
      if (present) openDetail(state.sel); else state.sel = null;
    } else if (dialog.open) { dialog.close(); }
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog.open) dialog.close(); });
})();
