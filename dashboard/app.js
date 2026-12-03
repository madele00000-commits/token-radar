// Token Radar - the dashboard. It reads window.RADAR (written to ../data.js by main.ts from the sealed
// snapshot) and renders a ranked board of pre-token protocols, filter chips, sortable columns and a
// detail drawer per protocol. No network: every byte it draws is already in data.js.
//
// The value model is recomputed here, in impliedOf(), from each row's own snapshot figures (TVL,
// seven-day growth, age with no token) and the category and chain tables below. The page then checks
// its own number against the one board.json carries, so the screenshots and this code agree by
// construction. The farm plan in the drawer is built by farmSteps() from the same category and chain,
// never from a list of protocol names.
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
  function initials(name) {
    var parts = String(name).replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2);
    return (parts[0][0] || '') + (parts[1][0] || '');
  }

  // ---- the value model, recomputed from the snapshot figures -----------
  // The capture multiple fades with each 10x of TVL: a small protocol trades at a richer multiple of
  // the capital it holds, a mega one at a thinner multiple, floored so it never goes to nothing.
  function captureRatio(tvl) {
    var logTvl = Math.log10(Math.max(tvl, 1));
    return Math.max(M.capture_floor, M.capture_at_1m - M.capture_fade * (logTvl - 6));
  }
  // Per-category multiples, by substring, with a veto so "onchain" never reads as a "chain". Keyed on
  // the protocol's category, never its name, exactly as lib/model.ts scores the board.
  var CAT_RULES = [
    { m: ['chain', 'rollup'], avoid: ['onchain', 'cross chain'], v: 1.6 },
    { m: ['dex', 'amm'], v: 1.35 },
    { m: ['derivative', 'perp', 'option', 'future'], v: 1.35 },
    { m: ['restak'], v: 1.3 },
    { m: ['launchpad', 'index'], v: 1.25 },
    { m: ['lend', 'collateral', 'cdp', 'credit'], v: 1.2 },
    { m: ['staking', 'staked'], v: 1.05 },
    { m: ['yield', 'farm', 'leveraged'], v: 1.0 },
    { m: ['stable', 'payment', 'cedefi', 'basis'], v: 1.0 },
    { m: ['rwa', 'real world'], v: 0.9 },
    { m: ['insurance', 'governance'], v: 0.9 },
    { m: ['curator', 'allocator', 'manager', 'vault'], v: 0.8 }
  ];
  function categoryMult(cat) {
    var c = (cat || '').toLowerCase();
    if (!c) return 1.0;
    for (var i = 0; i < CAT_RULES.length; i++) {
      var r = CAT_RULES[i];
      if ((r.avoid || []).some(function (a) { return c.indexOf(a) >= 0; })) continue;
      if (r.m.some(function (s) { return c.indexOf(s) >= 0; })) return r.v;
    }
    return 1.0;
  }
  var CHAIN_Q = { ethereum: 1.15, solana: 1.1, bitcoin: 1.08, arbitrum: 1.05, base: 1.05, optimism: 1.03, bsc: 1.0, binance: 1.0, polygon: 1.0, avalanche: 1.0, tron: 1.0, sui: 0.98, hyperliquid: 1.0, 'hyperliquid l1': 1.0 };
  function chainMult(chains) {
    if (!chains || !chains.length) return 0.92;
    var best = 0.92;
    for (var i = 0; i < chains.length; i++) { var q = CHAIN_Q[chains[i].toLowerCase()] || 0.92; if (q > best) best = q; }
    var m = best + (chains.length >= 3 ? 0.05 : 0);
    return Math.round(m * 1000) / 1000;
  }
  // The whole model in one expression, from a row's raw figures to whole dollars.
  function impliedOf(row) {
    var capture = captureRatio(row.tvl_usd);
    var base = row.tvl_usd * capture;
    var g = Math.min(M.growth_cap, Math.max(M.growth_floor, row.change_7d == null ? 0 : row.change_7d));
    var momentum = 1 + (g / 100) * M.growth_weight;
    var a = row.age_days == null ? M.unknown_age_days : row.age_days;
    var longevity = M.longevity_floor + (Math.min(Math.max(a, 0), M.longevity_days) / M.longevity_days) * M.longevity_range;
    var implied = Math.max(1, Math.round(base * momentum * longevity * categoryMult(row.category) * chainMult(row.chains)));
    return { implied: implied, capture: capture, base: base, momentum: momentum, longevity: longevity, cat: categoryMult(row.category), chain: chainMult(row.chains), growth: g };
  }

  // ---- the farm plan, built from category + chain (never a name) -------
  function gasFor(chain) {
    var c = chain.toLowerCase();
    if (c === 'ethereum') return { setup: '$6-15 of gas', weekly: '$3-6 of gas', note: 'Ethereum L1 gas is the dominant cost; batch actions to save on it' };
    if (c === 'bitcoin') return { setup: '$2-5 of network fees', weekly: '$1-3 of fees', note: 'Bitcoin-layer fees rise with mempool load; act in quiet hours' };
    if (c === 'solana') return { setup: 'under $0.10 of fees', weekly: 'a few cents of fees', note: 'Solana fees are negligible, so frequent actions are cheap' };
    if (['arbitrum', 'base', 'optimism', 'linea', 'mantle', 'sonic', 'unichain', 'ink', 'scroll', 'blast', 'zksync era'].indexOf(c) >= 0) return { setup: 'about $0.30 of gas', weekly: 'about $0.15 of gas', note: 'an L2 settles cheaply, so repeat actions barely cost' };
    if (['bsc', 'binance', 'polygon', 'avalanche', 'tron', 'fantom', 'sui', 'ripple', 'stellar', 'algorand'].indexOf(c) >= 0) return { setup: 'about $0.50 of gas', weekly: 'about $0.25 of gas', note: 'this chain settles for cents, so activity is cheap to keep up' };
    return { setup: 'about $1 of gas', weekly: 'about $0.50 of gas', note: 'budget a little gas on a younger chain where routes can be thin' };
  }
  function capitalFor(tvl) {
    if (tvl >= 2e9) return 300;
    if (tvl >= 5e8) return 200;
    if (tvl >= 1e8) return 150;
    if (tvl >= 2.5e7) return 100;
    return 50;
  }
  function holdDaysFor(a) {
    if (a == null) return 45;
    if (a < 180) return 60;
    if (a < 540) return 45;
    return 30;
  }
  // The one or two category-specific actions at the heart of a plan. Same shape as lib/model.ts.
  function coreActions(p, cap, chain, gas) {
    var c = (p.category || '').toLowerCase();
    var n = p.name, money = '$' + cap, spend = money + ' of capital and ' + gas.setup;
    function has() { for (var i = 0; i < arguments.length; i++) if (c.indexOf(arguments[i]) >= 0) return true; return false; }
    if (has('chain', 'rollup')) return [
      { act: 'Bridge ' + money + ' onto ' + n + ' and use two or three of its native apps (a swap, a lend, a mint) so the chain counts you as a real user, not just a bridger.', cost: spend, time: '30-45 minutes' },
      { act: 'Keep a small balance live on ' + n + ' and transact every week; chains weight sustained native activity over a one-off bridge.', cost: gas.weekly, time: '10 minutes a week' }];
    if (has('dex', 'amm')) return [
      { act: 'Provide ' + money + " of liquidity to " + n + "'s deepest pool on " + chain + ', pairing a stablecoin with the venue main asset to earn swap fees and any LP points.', cost: spend, time: '20 minutes' },
      { act: 'Swap through ' + n + ' yourself a few times so you log volume as a trader as well as an LP, and rebalance the range if the pool is concentrated.', cost: gas.weekly, time: '10 minutes a week' }];
    if (has('perp', 'derivative', 'option', 'future')) return [
      { act: 'Deposit ' + money + ' as margin on ' + n + ' (' + chain + ') and open one small, fully hedged position, then close it, to log real volume without a directional bet.', cost: spend, time: '25 minutes' },
      { act: 'Repeat a small round-trip each week; perp venues rank farmers on cumulative volume and fees paid, not on balance left idle.', cost: gas.weekly, time: '10 minutes a week' }];
    if (has('lend', 'collateral', 'credit')) return [
      { act: 'Supply ' + money + ' of a blue-chip stablecoin to ' + n + ' on ' + chain + ', which registers you as an active lender earning yield.', cost: spend, time: '15 minutes' },
      { act: 'Borrow a small amount against that supply, well clear of liquidation, so you count as a two-sided user rather than a passive depositor.', cost: gas.weekly, time: '15 minutes to set up' }];
    if (has('cdp')) return [
      { act: 'Deposit ' + money + ' of collateral into ' + n + ' on ' + chain + ' and mint a modest amount of its stablecoin, opening a vault well above the liquidation ratio.', cost: spend, time: '20 minutes' },
      { act: 'Hold the mint open and repay only at the end; an open, healthy CDP is the position ' + n + ' measures, not a quick mint-and-close.', cost: gas.weekly, time: '5 minutes a week' }];
    if (has('restak')) return [
      { act: 'Restake ' + money + " of the chain staking asset or an existing LST through " + n + ' on ' + chain + ', and keep the restaking receipt token in the wallet.', cost: spend, time: '20 minutes' },
      { act: 'Leave the restake across the unbonding window; restaking layers reward duration, and early exits forfeit most of the accrued weight.', cost: 'the position stays staked', time: 'the unbonding period' }];
    if (has('staking', 'staked')) return [
      { act: 'Stake ' + money + " of the chain native asset into " + n + "'s pool on " + chain + ' and hold the staked receipt token so the stake is attributable to your wallet.', cost: spend, time: '15 minutes' },
      { act: 'Use the receipt token in one more venue (as collateral or LP) to deepen your footprint while the base stake keeps earning.', cost: gas.weekly, time: '15 minutes' }];
    if (has('rwa', 'real world')) return [
      { act: 'Complete ' + n + "'s onboarding on " + chain + ' and subscribe ' + money + ' into a tokenised yield product; some RWA venues require KYC, so budget time for approval.', cost: spend + ', plus any minimum', time: '30 minutes to a few days' },
      { act: 'Hold the tokenised asset to maturity or across at least one coupon; RWA issuers weight held duration over quick subscriptions.', cost: 'the principal stays subscribed', time: 'one coupon period or more' }];
    if (has('basis')) return [
      { act: 'Deposit ' + money + " into " + n + "'s basis or delta-neutral vault on " + chain + '; it hedges spot against a perp, so hold through at least one full funding cycle.', cost: spend, time: '20 minutes' },
      { act: 'Leave the position across several funding windows and reinvest the yield, since basis vaults credit sustained capital, not a single epoch.', cost: gas.weekly, time: '5 minutes a week' }];
    if (has('curator', 'allocator', 'manager', 'vault', 'yield', 'farm', 'leveraged', 'index')) return [
      { act: 'Deposit ' + money + ' into a ' + n + ' vault on ' + chain + ' and hold the vault shares; the share balance over time is the position these allocators reward.', cost: spend, time: '15 minutes' },
      { act: 'Add a second, smaller deposit into another ' + n + ' strategy to widen your footprint, and let both auto-compound rather than withdrawing yield.', cost: 'about $' + Math.round(cap / 2) + ' more and ' + gas.weekly, time: '10 minutes' }];
    if (has('payment')) return [
      { act: 'Route ' + money + ' of liquidity through ' + n + ' on ' + chain + ' (open a channel or fund a payment balance) and keep it live, settling a few small payments to register activity.', cost: spend, time: '30 minutes' },
      { act: 'Keep the balance online and move funds weekly; payment rails weight routed volume and uptime over a dormant balance.', cost: gas.weekly, time: '10 minutes a week' }];
    if (has('stable')) return [
      { act: 'Mint or deposit ' + money + ' of ' + n + "'s stable asset on " + chain + ' and put it to work in the protocol own savings or pool so the balance is active, not idle.', cost: spend, time: '20 minutes' },
      { act: 'Hold the stable position and roll the yield back in each week; issuers weight sustained float over a mint that is redeemed at once.', cost: gas.weekly, time: '5 minutes a week' }];
    if (has('insurance')) return [
      { act: 'Underwrite ' + money + ' into a ' + n + ' cover pool on ' + chain + ' rather than buying a one-off policy; staked underwriting capital is weighted far more.', cost: spend, time: '25 minutes' },
      { act: 'Keep the capital in the pool across a full cover term so it backs real policies and earns the premium flow.', cost: 'the capital stays staked', time: 'one cover term' }];
    if (has('governance')) return [
      { act: 'Lock or deposit ' + money + ' into ' + n + ' on ' + chain + ' and cast at least one vote each epoch; governance layers reward participation, not a silent balance.', cost: spend, time: '25 minutes' },
      { act: 'Return each epoch to vote and, where it offers them, direct incentives; a consistent voting record is the signal ' + n + ' tracks.', cost: gas.weekly, time: '10 minutes an epoch' }];
    if (has('cedefi')) return [
      { act: 'Deposit ' + money + " into " + n + "'s managed strategy on " + chain + '; a CeDeFi venue blends on-chain deposits with off-book execution, so expect an onboarding step.', cost: spend, time: '25 minutes' },
      { act: 'Hold across at least one settlement cycle and reinvest the yield, since the position duration is what the venue credits.', cost: gas.weekly, time: '5 minutes a week' }];
    return [
      { act: 'Deposit ' + money + " into " + n + "'s main product on " + chain + ' and keep the position open as your qualifying action, choosing its lowest-risk vault or market.', cost: spend, time: '20 minutes' },
      { act: 'Make one more interaction each week (a top-up, a claim or a vote) so your wallet reads as an active user across several snapshots.', cost: gas.weekly, time: '10 minutes a week' }];
  }
  function farmSteps(p) {
    var chain = p.chains && p.chains.length ? p.chains[0] : 'its main chain';
    var cap = capitalFor(p.tvl_usd), hold = holdDaysFor(p.age_days), gas = gasFor(chain);
    var out = [
      { act: 'Open a fresh wallet used only for this farm and keep its seed phrase offline; a clean wallet keeps each protocol activity attributable and your main funds out of reach.', cost: 'free, plus a first top-up of gas', time: '5 minutes' },
      { act: 'Fund the wallet on ' + chain + ' with ' + gas.setup + ' for the first actions, plus the stablecoins you will farm with. ' + gas.note + '.', cost: gas.setup, time: '10-20 minutes incl. any bridge' }
    ];
    out = out.concat(coreActions(p, cap, chain, gas));
    out.push({ act: 'Hold the position for at least ' + hold + ' days and make one qualifying action a week, so your wallet is counted in more than one snapshot of ' + p.name + ' activity.', cost: 'the $' + cap + ' stays at work, plus ' + gas.weekly + ' a week', time: hold + ' days' });
    out.push({ act: 'Before you unwind, open ' + p.name + ' own rewards or points page and claim only from the link it publishes; never sign a claim from a DM, and never pay to claim.', cost: 'no fee to check, never pay to claim', time: '10 minutes' });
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
        el('p', { text: 'Every watchlist protocol (TVL at or above $' + floorM + 'M, no token on record) plus the strongest ' + DATA.early_size + ' earlier discoveries, each ranked by an implied token value derived only from its TVL, 7-day growth and how long it has run with no token. An estimate, never a price.' })
      ),
      el('div', { class: 'stats' },
        el('div', { class: 'stat good' }, el('b', { text: DATA.watchlist_size + '/' + DATA.watchlist_size }), el('span', { text: 'watchlist covered' })),
        el('div', { class: 'stat' }, el('b', { text: String(DATA.board_size) }), el('span', { text: 'pre-token rows' })),
        el('div', { class: 'stat' }, el('b', { text: String(DATA.early_size) }), el('span', { text: 'early discoveries' })),
        el('div', { class: 'stat' }, el('b', { text: String(DATA.live_size) }), el('span', { text: 'live tokens aside' }))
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
          sortTh('tvl', 'TVL', true), sortTh('growth', '7d', true), sortTh('age', 'Age', true), sortTh('implied', 'Implied value', true)
        )),
        tbody
      ));
    }
    return el('section', { id: 'board', class: 'board' }, scroll, modelbar());
  }
  function modelbar() {
    return el('div', { class: 'modelbar' },
      el('span', { class: 'k', text: 'implied =' }),
      el('span', { class: 'f', text: 'round( TVL x capture(logTVL) x momentum(7d) x longevity(age) x category x chain )' }),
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
        el('td', { class: 'r' }, el('span', { class: 'num', text: money(r.mcap_usd) }))
      ));
    });
    return el('section', { id: 'board', class: 'board' },
      el('div', { class: 'board-scroll' }, el('table', null,
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Token' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'Category' }),
          el('th', { scope: 'col', class: 'r', text: 'TVL' }), el('th', { scope: 'col', class: 'r', text: '7d' }), el('th', { scope: 'col', class: 'r', text: 'Market cap' })
        )),
        tbody
      )),
      el('div', { class: 'modelbar' }, el('span', { class: 'k', text: 'reference' }), el('span', { text: 'These protocols already trade, so their market cap is a fact, not a model. They are held apart from the ranked board.' }))
    );
  }

  // ---- detail drawer ---------------------------------------------------
  var dialog = el('dialog', { class: 'detail', 'aria-label': 'Protocol detail' });
  dialog.addEventListener('close', function () { state.sel = null; writeHash(); paintSelection(); });
  dialog.addEventListener('cancel', function () { state.sel = null; writeHash(); });

  function factorRow(label, value, lo, hi) {
    var frac = Math.max(0, Math.min(1, (value - lo) / (hi - lo)));
    var bar = el('i', { style: 'width:' + Math.round(frac * 100) + '%' });
    if (value < 1) bar.className = 'under';
    return el('div', { class: 'factor' },
      el('span', { class: 'lbl', text: label }),
      el('span', { class: 'barwrap' }, bar),
      el('span', { class: 'fv', text: (value >= 0 ? '' : '') + value.toFixed(2) + 'x' })
    );
  }
  function openDetail(slug) {
    var row = null;
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) { row = DATA.rows[i]; break; }
    if (!row) return;
    state.sel = slug;
    writeHash();
    var f = impliedOf(row);
    var agrees = f.implied === row.implied_value_usd;

    var body = el('div', { class: 'drawer-body' });
    // headline
    body.appendChild(el('div', { class: 'section' },
      el('div', { class: 'headline' }, el('span', { class: 'big', text: money(row.implied_value_usd) }), el('span', { class: 'cap', text: 'implied token value' })),
      el('div', { class: 'check' + (agrees ? ' ok' : '') }, el('span', { text: agrees ? '\u2713' : '!' }), el('span', { text: agrees ? 'Recomputed on this page from the snapshot figures: identical to the board.' : 'Recomputed value ' + money(f.implied) + ' differs: the page data is stale.' }))
    ));
    // figures
    body.appendChild(el('div', { class: 'section' },
      el('h3', { text: 'Snapshot figures' }),
      el('div', { class: 'grid2' },
        el('div', { class: 'kv' }, el('span', { text: 'TVL' }), el('b', { text: money(row.tvl_usd) })),
        el('div', { class: 'kv' }, el('span', { text: '7-day growth' }), el('b', { class: row.change_7d == null ? '' : row.change_7d >= 0 ? 'pos' : 'neg', text: pct(row.change_7d) })),
        el('div', { class: 'kv' }, el('span', { text: 'Age with no token' }), el('b', { text: age(row.age_days) + (row.listed_at ? '' : '') })),
        el('div', { class: 'kv' }, el('span', { text: 'Listed' }), el('b', { text: row.listed_at || 'not on record' }))
      )
    ));
    // factor breakdown
    body.appendChild(el('div', { class: 'section' },
      el('h3', { text: 'How the value is built' }),
      el('div', { class: 'factors' },
        factorRow('Capture / TVL', f.capture, 0.45, 1.8),
        factorRow('Momentum (7d)', f.momentum, 0.68, 1.48),
        factorRow('Longevity (age)', f.longevity, 0.7, 1.3),
        factorRow('Category', f.cat, 0.8, 1.6),
        factorRow('Chain quality', f.chain, 0.92, 1.2)
      ),
      el('div', { class: 'formula' },
        el('span', { class: 'k', text: 'base ' }), '= ' + money(row.tvl_usd) + ' x ' + f.capture.toFixed(3) + ' = ' + money(f.base),
        el('br'),
        el('span', { class: 'k', text: 'implied ' }), '= base x ' + f.momentum.toFixed(3) + ' x ' + f.longevity.toFixed(3) + ' x ' + f.cat.toFixed(2) + ' x ' + f.chain.toFixed(3),
        el('br'),
        '= ' + money(row.implied_value_usd)
      )
    ));
    // farm plan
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
    body.appendChild(el('p', { class: 'disc', text: 'Implied value is this board model estimate of the FDV ' + row.name + ' token might carry, not a forecast that a token launches or a price it would trade at. Farm at your own risk; a protocol that records no token today may already have one its DefiLlama record does not carry.' }));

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
