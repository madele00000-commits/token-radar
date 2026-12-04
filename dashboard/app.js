// Token Radar: pre-token protocols ranked by a blind-tested implied-value model.
//
// THE MODEL (lib/model.ts, version token-radar-3; this page recomputes every row from
// the shipped coefficients in data.js and checks it against the board, so the page's
// arithmetic and board.json are visibly the same):
//   value   log value = intercept + median shift + b1*log TVL + b2*log(1 + chain count)
//           + a per-category offset, least squares on the snapshot's priced peers with
//           exchange (CEX) peers excluded from the fit. 7-day growth and tokenless age
//           were fitted as candidate terms and dropped on blind tests; age lives in the
//           odds model. No name is special-cased.
//   range   the stated 80% range is cross-conformal: 10th/90th percentiles of pooled
//           out-of-fold residuals (five hash folds plus a temporal fold).
//   odds    launch propensity from a ridge logistic model (log TVL, growth, log age,
//           chain count, category), kept because it beats the peer-share reading on
//           blind Brier score. Odds weight farm expected value only.
//   ledger  every one of the snapshot's protocols sits in exactly one named lane:
//           ranked, live priced, live unpriced, or set aside with a stated reason.
//
// This file renders five views from window.RADAR (data.js): the ranked board with a
// per-protocol detail drawer, Method & validation with the comps scatter, the
// 758-protocol ledger, the live-token view, and value analytics. No network, no framework.

"use strict";

const R = window.RADAR;
const V = R.validation;
const I = R.integrity;
const main = document.getElementById("board");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (n) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const a = Math.abs(n); const s = n < 0 ? "-$" : "$";
  if (a >= 1e9) return s + (a / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return s + (a / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return s + (a / 1e3).toFixed(1) + "K";
  return s + Math.round(a);
};
const usd0 = (n) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const a = Math.abs(n); const s = n < 0 ? "-$" : "$";
  if (a >= 1e9) return s + Math.round(a / 1e9) + "B";
  if (a >= 1e6) return s + Math.round(a / 1e6) + "M";
  if (a >= 1e3) return s + Math.round(a / 1e3) + "K";
  return s + Math.round(a);
};
const pct = (n, d = 1) => (n === null || n === undefined ? "—" : n.toFixed(d) + "%");
const pctPoints = (n) => (n === null || n === undefined ? "—" : (n >= 0 ? "+" : "") + n.toFixed(1) + "%");
const ageFmt = (d) => (d === null || d === undefined ? "—" : d >= 365 ? (d / 365).toFixed(1) + "yr" : Math.round(d) + "d");

/** Recompute one row's implied value from the shipped coefficients: the page's own check. */
function recompute(row) {
  const f = V.fit;
  return Math.round(Math.exp(f.intercept + f.median_shift + f.log_tvl * row.log_tvl + f.log_nch * row.log_nch + row.category_offset));
}
const recomputeOk = R.rows.filter((r) => Math.abs(recompute(r) - r.implied_value_usd) <= Math.max(2, r.implied_value_usd * 0.001)).length;

const state = { view: "board", category: "All", verdict: "All", search: "", watchlistOnly: false, sortKey: "rank", sortDir: 1, selected: null, lane: "All" };

function verdictClass(v) {
  if (v.startsWith("Strong") || v.startsWith("Worth")) return "verdict-farm";
  if (v.startsWith("Thin")) return "verdict-marginal";
  if (v.startsWith("Not worth")) return "verdict-skip";
  return "verdict-other";
}
function verdictGroup(v) {
  const s = verdictShort(v);
  if (s.startsWith("Strong") || s.startsWith("Worth")) return "farm";
  if (s.startsWith("Thin")) return "marginal";
  if (s.startsWith("Not worth")) return "skip";
  return "other";
}
function verdictShort(v) { return v.split(":")[0]; }

/* ---------- small SVG chart helpers ---------- */

function svgOpen(w, h, label) {
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" preserveAspectRatio="xMidYMid meet">`;
}
function niceTicks(lo, hi, n) {
  const span = hi - lo || 1;
  const step0 = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => span / s <= n + 1) ?? step0;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/** The comps scatter: every priced peer's market cap against its TVL, the fitted trace,
 *  and the board's pre-token implied values as hollow marks. Log-log, both axes. */
function scatterHtml() {
  const peers = R.peers;
  if (!peers || peers.length < 10) return "";
  const W = 980, H = 380, PL = 64, PR = 18, PT = 14, PB = 42;
  const iw = W - PL - PR, ih = H - PT - PB;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of peers) { x0 = Math.min(x0, p.log_tvl); x1 = Math.max(x1, p.log_tvl); y0 = Math.min(y0, p.log_mcap); y1 = Math.max(y1, p.log_mcap); }
  for (const r of R.rows.slice(0, 60)) { x0 = Math.min(x0, r.log_tvl); y0 = Math.min(y0, Math.log(Math.max(1, r.implied_value_usd))); y1 = Math.max(y1, Math.log(Math.max(1, r.implied_value_usd))); }
  x0 -= 0.4; x1 += 0.4; y0 -= 0.6; y1 += 0.6;
  const X = (v) => PL + ((v - x0) / (x1 - x0)) * iw;
  const Y = (v) => PT + ih - ((v - y0) / (y1 - y0)) * ih;
  const xt = niceTicks(x0, x1, 7).map((v) => {
    const x = X(v);
    return `<line class="grid" x1="${x}" y1="${PT}" x2="${x}" y2="${PT + ih}"/><text class="tick" x="${x}" y="${H - PB + 16}" text-anchor="middle">$${Math.round(Math.exp(v) / 1e6)}M</text>`;
  }).join("");
  const yt = niceTicks(y0, y1, 6).map((v) => {
    const y = Y(v);
    return `<line class="grid" x1="${PL}" y1="${y}" x2="${PL + iw}" y2="${y}"/><text class="tick" x="${PL - 8}" y="${y + 3}" text-anchor="end">$${v >= 9 ? Math.round(Math.exp(v) / 1e9) + "B" : Math.round(Math.exp(v) / 1e6) + "M"}</text>`;
  }).join("");
  const pts = peers.map((p) => `<circle class="pt" cx="${X(p.log_tvl).toFixed(1)}" cy="${Y(p.log_mcap).toFixed(1)}" r="3"/>`).join("");
  // The fitted trace: each peer's own prediction, joined in TVL order — the curve the
  // board's pre-token rows are read off.
  const trace = peers.slice().sort((a, b) => a.log_tvl - b.log_tvl).map((p, i) => `${i === 0 ? "M" : "L"}${X(p.log_tvl).toFixed(1)},${Y(p.pred_log).toFixed(1)}`).join(" ");
  const tops = R.rows.slice(0, 40);
  const board = tops.map((r) => {
    const x = X(r.log_tvl), y = Y(Math.log(Math.max(1, r.implied_value_usd)));
    const top3 = r.rank <= 3;
    return `<path class="boardpt" d="M${x},${y - 6} L${x + 5},${y} L${x},${y + 6} L${x - 5},${y} Z" ${top3 ? 'stroke-width="2.4"' : ""}><title>#${r.rank} ${esc(r.name)} — implied ${usd(r.implied_value_usd)}</title></path>`;
  }).join("");
  const names = tops.slice(0, 5).map((r) => {
    const x = X(r.log_tvl), y = Y(Math.log(Math.max(1, r.implied_value_usd)));
    return `<text class="hl" x="${Math.min(W - 150, x + 9)}" y="${y - 7}">#${r.rank} ${esc(r.name.length > 22 ? r.name.slice(0, 21) + "…" : r.name)}</text>`;
  }).join("");
  return `<div class="chart"><h3>The comps curve: where a launch would price</h3>
    <p class="note">Every dot is a protocol whose token already trades — TVL on the x axis, market cap on the y, both log. The amber trace is the shipped fit (log mcap on log TVL + chain count + category offset); the hollow diamonds are this board's top-40 pre-token implied values, read off the same curve. Pre-token rows sit where the market would price them if their record stayed as it is.</p>
    ${svgOpen(W, H, "Comps scatter: priced peers' market cap against TVL with the fitted curve and top board implied values")}
      ${xt}${yt}<path class="pred" d="${trace}"/>${pts}${board}${names}
      <text class="lbl" x="${PL}" y="12">log market cap →</text>
      <text class="lbl" x="${W - PR}" y="${H - 8}" text-anchor="end">← log TVL</text>
    </svg>
    <div class="legend"><span><i style="background:var(--accent)"></i>priced peer (market's own value)</span><span><i style="background:none;border:1.5px solid var(--warn);border-radius:2px"></i>pre-token implied value</span><span><i style="background:var(--warn)"></i>fitted trace</span></div>
    <p class="chartcap">${peers.length} priced peers drawn; ${R.rows.length} pre-token rows ranked; axes are natural-log dollars.</p></div>`;
}

/** Histogram of the board's implied values in log space. */
function valueHistHtml() {
  const vals = R.rows.map((r) => Math.log(Math.max(1, r.implied_value_usd))).sort((a, b) => a - b);
  if (vals.length < 8) return "";
  const BINS = 16;
  const lo = vals[0], hi = vals[vals.length - 1];
  const span = hi - lo || 1;
  const counts = new Array(BINS).fill(0);
  for (const v of vals) counts[Math.min(BINS - 1, Math.floor(((v - lo) / span) * BINS))]++;
  const max = Math.max(...counts);
  const W = 460, H = 150, PL = 8, PB = 20, PT = 8;
  const bw = (W - PL * 2) / BINS;
  const bars = counts.map((c, i) => {
    const h = (c / max) * (H - PT - PB);
    const x = PL + i * bw;
    return `<rect x="${x.toFixed(1)}" y="${(H - PB - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" fill="${i === counts.indexOf(max) ? "var(--warn)" : "var(--accent-dim)"}"/>` +
      (c > 0 ? `<text class="tick" x="${(x + bw / 2).toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="var(--faint)">${c}</text>` : "");
  }).join("");
  const loLbl = usd0(Math.exp(lo)), hiLbl = usd0(Math.exp(hi));
  return `<div class="chart slim"><h3>Implied value distribution</h3>
    ${svgOpen(W, H, "Histogram of board implied values in log space")}${bars}
      <text class="tick" x="${PL}" y="${H - PB - (H - PT - PB) / 2}" transform="rotate(-90 ${PL} ${H - PB - (H - PT - PB) / 2})" text-anchor="middle">rows</text>
      <text class="lbl" x="${PL}" y="12">${loLbl}</text><text class="lbl" x="${W - PL}" y="12" text-anchor="end">${hiLbl}</text>
    </svg><p class="chartcap">${R.rows.length} ranked rows, log-scale implied value, ${BINS} bins.</p></div>`;
}

/** Horizontal bars of the largest category offsets, in log points. */
function offsetChartHtml() {
  const f = V.fit;
  const entries = Object.entries(f.category_offset).map(([c, v]) => ({ c, v, n: f.category_n[c] ?? 0 })).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 12);
  if (!entries.length) return "";
  const maxAbs = Math.max(...entries.map((e) => Math.abs(e.v)), 0.01);
  const W = 460, rowH = 22, H = entries.length * rowH + 26, mid = 130;
  const rows = entries.map((e, i) => {
    const y = 20 + i * rowH;
    const w = (Math.abs(e.v) / maxAbs) * (W - mid - 90);
    const x = e.v >= 0 ? mid : mid - w;
    return `<text class="lbl" x="8" y="${y + 13}">${esc(e.c.length > 20 ? e.c.slice(0, 19) + "…" : e.c)}</text>` +
      `<rect x="${mid}" y="${y + 4}" width="1" height="12" fill="var(--border)"/>` +
      `<rect x="${x.toFixed(1)}" y="${y + 4}" width="${w.toFixed(1)}" height="12" fill="${e.v >= 0 ? "var(--accent)" : "var(--neg)"}" fill-opacity="0.8"/>` +
      `<text class="tick" x="${(e.v >= 0 ? x + w + 6 : x - 6).toFixed(1)}" y="${y + 13}" text-anchor="${e.v >= 0 ? "start" : "end"}" fill="var(--muted)">${e.v >= 0 ? "+" : ""}${e.v.toFixed(2)}</text>`;
  }).join("");
  return `<div class="chart"><h3>Category offsets</h3>
    <p class="note">Each category's median residual from the global fit, shrunk by n/(n+8) and earned only with 3+ fitted peers. Positive lifts a protocol's implied value; negative discounts it.</p>
    ${svgOpen(W, H, "Category offset bars")}${rows}<text class="tick" x="${mid}" y="${H - 4}" text-anchor="middle">0</text></svg></div>`;
}

/** Histogram of priced peers' residuals: how honest the stated range is. */
function residHistHtml() {
  const res = R.peers.map((p) => p.resid).sort((a, b) => a - b);
  if (res.length < 10) return "";
  const lo = -2.2, hi = 2.2, BINS = 22;
  const counts = new Array(BINS).fill(0);
  for (const v of res) if (v >= lo && v <= hi) counts[Math.floor(((v - lo) / (hi - lo)) * BINS)]++;
  const max = Math.max(...counts, 1);
  const W = 460, H = 130, PL = 8, PB = 18, PT = 8;
  const bw = (W - PL * 2) / BINS;
  const bars = counts.map((c, i) => {
    const h = (c / max) * (H - PT - PB);
    const x = PL + i * bw;
    const v = lo + ((i + 0.5) / BINS) * (hi - lo);
    const inRange = v >= V.interval_lo_log && v <= V.interval_hi_log;
    return `<rect x="${x.toFixed(1)}" y="${(H - PB - h).toFixed(1)}" width="${(bw - 1.5).toFixed(1)}" height="${h.toFixed(1)}" fill="${inRange ? "var(--accent)" : "var(--accent-dim)"}" fill-opacity="${inRange ? 0.9 : 0.45}"/>`;
  }).join("");
  const xlo = PL + ((V.interval_lo_log - lo) / (hi - lo)) * (W - PL * 2);
  const xhi = PL + ((V.interval_hi_log - lo) / (hi - lo)) * (W - PL * 2);
  return `<div class="chart"><h3>Fit residuals on priced peers</h3>
    <p class="note">log(actual mcap) − log(fitted) for each of the ${R.peers.length} priced peers. The shaded band is the stated 80% range ([${V.interval_lo_log}, ${V.interval_hi_log}] in log space); ${(100 * res.filter((v) => v >= V.interval_lo_log && v <= V.interval_hi_log).length / res.length).toFixed(1)}% of peers land inside it — the honest check behind every row's range.</p>
    ${svgOpen(W, H, "Residual histogram")}
      <rect x="${xlo.toFixed(1)}" y="${PT}" width="${(xhi - xlo).toFixed(1)}" height="${H - PT - PB}" fill="var(--accent)" fill-opacity="0.08"/>
      ${bars}
      <line class="axis" x1="${((W - PL * 2) / 2 + PL).toFixed(1)}" y1="${PT}" x2="${((W - PL * 2) / 2 + PL).toFixed(1)}" y2="${H - PB}"/>
      <text class="tick" x="${PL}" y="${H - 5}">−2.2</text><text class="tick" x="${W / 2}" y="${H - 5}" text-anchor="middle">0</text><text class="tick" x="${W - PL}" y="${H - 5}" text-anchor="end">+2.2</text>
    </svg></div>`;
}

/* ---------- views ---------- */

function coverHtml() {
  const r1 = V.holdout[0]; const r3 = V.holdout[2];
  const checks = I.self_checks.map((c) => `<span><span class="${c.pass ? "pass" : "fail"}">${c.pass ? "PASS" : "FAIL"}</span> <span class="nm">${esc(c.name)}</span> <span class="muted">(${esc(c.detail)})</span></span>`).join("");
  const pageCheck = recomputeOk === R.rows.length;
  const verdictCounts = R.rows.reduce((m, r) => { const k = verdictShort(r.verdict); m[k] = (m[k] ?? 0) + 1; return m; }, {});
  const vchips = Object.entries(verdictCounts).map(([k, n]) => `<span class="chip"><b>${n}</b> ${esc(k.toLowerCase())}</span>`).join("");
  return `<section class="cover">
    <div class="kicker">Token Radar · pre-token launch radar · snapshot ${esc(R.as_of)}</div>
    <h1>Every protocol that records no token, priced by a model that had to earn each term blind</h1>
    <p class="sub">Implied value is a least-squares fit on the snapshot's own priced peers — log market cap on log TVL, chain count and shrunken category offsets — validated on four blind protocols plus twenty seeded splits against a flat-multiple benchmark. Launch odds come from a ridge logistic model scored on blind Brier. Every one of the ${I.protocols_read} protocols sits in a named lane, and each ranked row carries a dated, costed farm plan ending in net dollars per hour.</p>
    <div class="strip">
      <span class="chip"><b>${I.protocols_read}</b> protocols read</span>
      <span class="chip"><b>${I.board_rows}</b> ranked (${I.watchlist_covered}/${I.watchlist_size} watchlist + ${I.early_rows} early)</span>
      <span class="chip">fitted on <b>${I.calibration_n}</b> priced peers</span>
      <span class="chip">blind miss <b>x${r1.mult.toFixed(1)}</b> vs flat x${V.flat_benchmark.r1.mult.toFixed(1)}</span>
      <span class="chip">odds Brier <b>${V.odds.hash_half.logistic_brier}</b> vs peer-share ${V.odds.hash_half.peer_brier}</span>
      <span class="chip">range coverage <b>${r1.coverage_pct}%</b> / temporal ${r3.coverage_pct}% (nominal 80%)</span>
      ${vchips}
    </div>
    <div class="headline">
      <div class="stat"><div class="v">${r1.med_ape_pct}%</div><div class="k">round 1 blind median error</div></div>
      <div class="stat"><div class="v">${V.holdout[1].med_ape_pct}%</div><div class="k">round 2 blind median error</div></div>
      <div class="stat"><div class="v">x${V.loo.mult.toFixed(1)}</div><div class="k">leave-one-out blind miss (flat x${V.flat_benchmark.loo.mult.toFixed(1)})</div></div>
      <div class="stat"><div class="v">${V.rep20.med_ape_pct}%</div><div class="k">mean median error, ${V.rep20.splits} seeded splits</div></div>
    </div>
    ${pickHtml()}
    <div class="checks">${checks}<span><span class="${pageCheck ? "pass" : "fail"}">${pageCheck ? "PASS" : "FAIL"}</span> page recomputes board <span class="muted">(${recomputeOk}/${R.rows.length} rows re-derive from shipped coefficients in this page)</span></span></div>
  </section>`;
}

/** The board's answer up front: the rank-1 protocol with the numbers a reader
 *  needs before scrolling — implied value, its stated range, launch odds and
 *  the farm verdict. Every figure is the same row the table below ranks first. */
function pickHtml() {
  const top = R.rows.length ? R.rows.reduce((a, b) => (b.rank < a.rank ? b : a)) : null;
  if (!top) return "";
  return `<div class="pick"><span class="pick-tag">TOP PICK</span><span>#${top.rank} ${esc(top.name)} — implied <b class="num">${usd(top.implied_value_usd)}</b>, stated range ${usd0(top.value_low_usd)}–${usd0(top.value_high_usd)}, launch odds <b class="num">${(top.propensity * 100).toFixed(0)}%</b>, farm net <b class="num">${usd(top.net_per_hour_usd)}/h</b> (${esc(verdictShort(top.verdict))})</span><span class="muted small">the dated farm plan is in its row's detail view</span></div>`;
}

function tabsHtml() {
  const tabs = [["board", `Board (${R.board_size})`], ["method", "Method & validation"], ["ledger", `Ledger (${I.protocols_read})`], ["live", "Live tokens"]];
  return `<nav class="tabs" role="tablist">${tabs.map(([id, label]) => `<button role="tab" data-view="${id}" aria-selected="${state.view === id}">${label}</button>`).join("")}</nav>`;
}

function filteredRows() {
  let rows = R.rows.filter((r) =>
    (state.category === "All" || (r.category ?? "Other") === state.category) &&
    (state.verdict === "All" || verdictShort(r.verdict) === state.verdict) &&
    (!state.watchlistOnly || r.watchlist) &&
    (state.search === "" || (r.name + " " + (r.category ?? "") + " " + r.chains.join(" ")).toLowerCase().includes(state.search.toLowerCase())));
  const key = state.sortKey; const dir = state.sortDir;
  rows = [...rows].sort((a, b) => {
    const av = a[key]; const bv = b[key];
    if (typeof av === "string") return dir * av.localeCompare(bv);
    return dir * ((av ?? 0) - (bv ?? 0));
  });
  return rows;
}

function boardHtml() {
  const cats = ["All", ...new Set(R.rows.map((r) => r.category ?? "Other"))].sort((a, b) => (a === "All" ? -1 : b === "All" ? 1 : a.localeCompare(b)));
  const verdicts = ["All", ...new Set(R.rows.map((r) => verdictShort(r.verdict)))];
  const rows = filteredRows();
  const th = (label, key, cls = "") => `<th class="sortable ${cls}" data-sort="${key}">${label}${state.sortKey === key ? (state.sortDir > 0 ? " ↑" : " ↓") : ""}</th>`;
  const body = rows.map((r) => {
    const span = r.value_high_usd > r.value_low_usd ? Math.min(100, Math.max(4, ((r.implied_value_usd - r.value_low_usd) / (r.value_high_usd - r.value_low_usd)) * 100)) : 50;
    return `<tr class="row" data-slug="${esc(r.slug)}" tabindex="0">
    <td><span class="rank">${r.rank}</span><br><span class="rankrange">${r.rank_best}–${r.rank_worst}</span></td>
    <td><span class="pname">${esc(r.name)}</span>${r.watchlist ? '<span class="badge">WATCHLIST</span>' : ""}<br><span class="muted small">${esc(r.category ?? "Other")} · ${esc(r.chains.slice(0, 3).join(", "))}${r.chains.length > 3 ? ` +${r.chains.length - 3}` : ""}</span></td>
    <td class="n">${usd0(r.tvl_usd)}</td>
    <td class="n ${r.change_7d !== null && r.change_7d < 0 ? "neg" : "pos"}">${pctPoints(r.change_7d)}</td>
    <td class="n">${ageFmt(r.age_days)}</td>
    <td class="n"><b>${usd(r.implied_value_usd)}</b><br><span class="vbar"><i style="left:${span.toFixed(0)}%"></i></span> <span class="range">${usd0(r.value_low_usd)}–${usd0(r.value_high_usd)}</span></td>
    <td class="n">${(r.propensity * 100).toFixed(0)}%</td>
    <td class="n">${usd0(r.expected_value_usd)}</td>
    <td class="n ${r.net_per_hour_usd < 0 ? "neg" : "pos"}">${usd(r.net_per_hour_usd)}/h</td>
    <td class="${verdictClass(r.verdict)}">${esc(verdictShort(r.verdict))}<br><span class="muted small num">${r.cover_x}x cover</span></td>
  </tr>`;}).join("");
  return `<div class="controls">
      <label>Search<input type="search" id="q" value="${esc(state.search)}" placeholder="name, category, chain"></label>
      <label>Category<select aria-label="Category" id="cat">${cats.map((c) => `<option ${state.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label>Verdict<select id="verd">${verdicts.map((c) => `<option ${state.verdict === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label class="check"><input type="checkbox" id="wl" ${state.watchlistOnly ? "checked" : ""}> Watchlist only</label>
      <span class="spacer"></span>
      <span class="muted small">${rows.length} of ${R.rows.length} ranked · rank range = rank at either end of the stated value range · bar = where the point sits in its range</span>
      <button class="plain" id="csv">Download CSV</button>
    </div>
    <div class="strip" style="margin-bottom:var(--s3)">
      <span class="chip"><b>${rows.filter((r) => verdictGroup(r.verdict) === "farm").length}</b> farm verdicts</span>
      <span class="chip"><b>${rows.filter((r) => verdictGroup(r.verdict) === "marginal").length}</b> marginal</span>
      <span class="chip"><b>${rows.filter((r) => verdictGroup(r.verdict) === "skip").length}</b> skip</span>
      <span class="chip"><b>${rows.filter((r) => r.watchlist).length}</b> watchlist rows shown</span>
      <span class="chip"><b>${I.protocols_read}</b> protocols in named lanes: <b>${R.rows.length}</b> ranked · <b>${(I.lanes.find((l) => l.id === "live_priced") ?? {}).count ?? "—"}</b> live priced · <b>${R.set_aside.length}</b> set aside, each with its reason</span>
      <span class="chip">every term kept only if it lowers the blind miss: log TVL + log(1+chains) + category offset; 7-day growth and tokenless age tested and rejected (Method view)</span>
    </div>
    ${evidenceHtml()}
    ${valueHistHtml()}
    <section class="panel"><table>
      <thead><tr>${th("Rank", "rank")}${th("Protocol", "name")}${th("TVL", "tvl_usd", "n")}${th("7d", "change_7d", "n")}${th("No-token age", "age_days", "n")}${th("Implied value", "implied_value_usd", "n")}${th("Launch odds", "propensity", "n")}${th("Expected value", "expected_value_usd", "n")}${th("Net / hour", "net_per_hour_usd", "n")}${th("Verdict", "cover_x")}</tr></thead>
      <tbody>${body || '<tr><td colspan="10" class="muted">No ranked protocol matches these filters.</td></tr>'}</tbody>
    </table></section>
    ${state.selected ? detailHtml(R.rows.find((r) => r.slug === state.selected)) : ""}`;
}

function detailHtml(r) {
  if (!r) return "";
  const maxAbs = Math.max(...r.contributions.map((c) => Math.abs(c.log_points)), 0.01);
  const contrib = r.contributions.map((c) => {
    const w = (Math.abs(c.log_points) / maxAbs) * 50;
    const left = c.log_points >= 0 ? 50 : 50 - w;
    return `<div class="line"><span>${esc(c.label)}</span><span class="num" style="text-align:right">${c.log_points >= 0 ? "+" : ""}${c.log_points.toFixed(2)}</span><span class="bar ${c.log_points < 0 ? "neg" : ""}"><i style="left:${left.toFixed(1)}%;width:${w.toFixed(1)}%"></i></span></div>`;
  }).join("");
  const comps = r.comps.map((c) => `<tr><td>${esc(c.name)}<br><span class="muted small">${esc(c.category)}</span></td><td class="n">${usd0(c.tvl_usd)}</td><td class="n">${usd0(c.mcap_usd)}</td><td class="n">${c.ratio.toFixed(2)}x</td></tr>`).join("");
  const steps = r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join("");
  const breakeven = r.breakeven_share_pct > 0 ? `1 in ${Math.round(100 / r.breakeven_share_pct).toLocaleString("en-US")}` : "—";
  const ratio = r.tvl_usd > 0 ? (r.implied_value_usd / r.tvl_usd).toFixed(2) : "—";
  return `<section class="panel drawer" aria-label="Protocol detail">
    <h2>#${r.rank} ${esc(r.name)} <span class="muted small">${esc(r.category ?? "Other")} · ${esc(r.chains.join(", "))} · TVL ${usd0(r.tvl_usd)} · 7d ${pctPoints(r.change_7d)} · tokenless age ${r.age_days === null ? "not recorded" : r.age_days + " days"}</span></h2>
    <div class="bignum" style="margin:var(--s3) 0">${usd(r.implied_value_usd)} <span class="muted" style="font-size:14px;font-weight:400">implied launch value · stated 80% range ${usd(r.value_low_usd)} – ${usd(r.value_high_usd)} · rank ${r.rank_best}–${r.rank_worst} across it</span></div>
    <div class="grid">
      <div><h3>What moves the value</h3>
        <p class="note">Log-space term contributions; they sum to the fitted log value. This row's implied mcap/TVL is <b class="num">${ratio}x</b>.</p>
        <div class="contrib">${contrib}</div>
        <h3>Nearest priced peers</h3>
        <table><thead><tr><th>Peer</th><th class="n">TVL</th><th class="n">Market cap</th><th class="n">Mcap/TVL</th></tr></thead><tbody>${comps}</tbody></table>
        <p class="note">Priced peers nearest in log TVL, same category first — the market's own prices the fit is read from.</p>
      </div>
      <div><h3>Launch odds and farm economics</h3>
        <div class="kv">
          <span class="k2">Launch odds (logistic model)</span><span class="v">${(r.propensity * 100).toFixed(1)}%</span>
          <span class="k2">Peer-share reading (v4 method)</span><span class="v">${(r.peer_share * 100).toFixed(1)}%</span>
          <span class="k2">Expected value, one wallet</span><span class="v">${usd(r.expected_value_usd)}</span>
          <span class="k2">Full cost stack</span><span class="v">$${r.farm_cost_usd.toFixed(2)}</span>
          <span class="k2">Net per hands-on hour</span><span class="v">${usd(r.net_per_hour_usd)}/h</span>
          <span class="k2">Net across the plan</span><span class="v">${usd(r.farm_net_usd)} / ${r.farm_hours ?? "—"}h hands-on</span>
          <span class="k2">Same capital in a 4% T-bill, ${r.farm_hold_days ?? "—"}d</span><span class="v">${usd(r.farm_opp_usd)}</span>
          <span class="k2">Break-even launch share</span><span class="v">${breakeven} of launch value</span>
          <span class="k2">Verdict</span><span class="v">${esc(verdictShort(r.verdict))} (${r.cover_x}x)</span>
        </div>
        <p class="note">Expected value = implied value × launch odds × a stated 0.005% wallet share of a launch. Odds are a cross-section propensity read from one snapshot, Brier-tested blind (Method view), not a measured launch probability.</p>
        <h3>Farm economics sensitivity</h3>
        <p class="note">Expected value scales linearly with the wallet's share of launch value; the cost stack does not. Net at multiples of the stated 0.005% share:</p>
        <table><thead><tr><th>Wallet share</th><th class="n">Expected value</th><th class="n">Net</th></tr></thead><tbody>${[0.5, 1, 2, 4].map((k) => {
          const ev = r.expected_value_usd * k;
          const net = ev - r.farm_cost_usd;
          return `<tr><td class="n">${k}× stated</td><td class="n">${usd(ev)}</td><td class="n ${net < 0 ? "neg" : "pos"}">${usd(net)}</td></tr>`;
        }).join("")}</tbody></table>
        <h3>Dated farm plan</h3>
        <ol class="steps">${steps}</ol>
      </div>
    </div>
  </section>`;
}

function methodHtml() {
  const f = V.fit;
  const rounds = V.holdout.map((r) => `<tr><td>${esc(r.split)}</td><td class="n">${r.train_n} / ${r.test_n}</td><td class="n">${r.med_ape_pct}%</td><td class="n">x${r.mult.toFixed(2)}</td><td class="n">${r.within_2x_pct}%</td><td class="n">${r.coverage_pct}%</td><td class="n">${r.spearman.toFixed(2)}</td></tr>`).join("");
  const ablations = V.ablations.map((a) => `<tr><td>${esc(a.name)}<br><span class="muted small">${esc(a.note)}</span></td><td class="${a.verdict === "kept" ? "kept" : "dropped"}">${a.verdict}</td><td class="n">${a.r1_med_ape_pct}% / ${a.r1_within_2x_pct}%</td><td class="n">${a.r2_med_ape_pct}% / ${a.r2_within_2x_pct}%</td><td class="n">${a.rep20_med_ape_pct}% / ${a.rep20_within_2x_pct}%</td><td class="n">${a.loo_med_ape_pct}% / ${a.loo_within_2x_pct}%</td></tr>`).join("");
  const o = V.odds;
  const offsets = Object.entries(f.category_offset).map(([c, v]) => `<tr><td>${esc(c)}</td><td class="n">${f.category_n[c] ?? 0}</td><td class="n">${v >= 0 ? "+" : ""}${v.toFixed(2)}</td><td class="n">x${Math.exp(v).toFixed(2)}</td></tr>`).join("");
  return `<div class="grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:var(--s4)">
    <section class="panel" style="grid-column:1/-1"><h2>Method &amp; validation</h2>
    <p class="note">Every number below is computed by lib/model.ts from the sealed snapshot at run time and shipped in data.js; this page renders that record and recomputes each row from the coefficients. Terms are kept only if they improve blind tests across four protocols, placebo included.</p>
    <div class="eq">log value = ${f.intercept} + ${f.median_shift} (median shift) + ${f.log_tvl} × log TVL + ${f.log_nch} × log(1 + chains) + category offset</div>
    <p class="note">Fitted by least squares on ${f.n_fit} priced peers (${f.n_priced} priced in the snapshot; ${I.cex_peers_set_aside_from_fit} exchange peers excluded from the fit — the board never ranks exchange products, and they stay in blind test sets). Category offsets are median residuals shrunk by n/(n+8), earned only with 3+ fitted peers.</p>
    <h3>Blind rounds (refit from scratch, scored unseen)</h3>
    <table><thead><tr><th>Split</th><th class="n">Train / test</th><th class="n">Median error</th><th class="n">Blind miss</th><th class="n">Within 2x</th><th class="n">Range coverage</th><th class="n">Rank corr.</th></tr></thead><tbody>${rounds}
    <tr><td>Leave-one-out (all priced peers)</td><td class="n">${f.n_priced - 1} / 1 ×${f.n_priced}</td><td class="n">${V.loo.med_ape_pct}%</td><td class="n">x${V.loo.mult.toFixed(2)}</td><td class="n">${V.loo.within_2x_pct}%</td><td class="n">${V.loo.coverage_pct}%</td><td class="n">${V.loo.spearman.toFixed(2)}</td></tr>
    <tr><td>20 seeded within-category half splits (mean)</td><td class="n">half / half</td><td class="n">${V.rep20.med_ape_pct}%</td><td class="n">x${V.rep20.mult.toFixed(2)}</td><td class="n">${V.rep20.within_2x_pct}%</td><td class="n">—</td><td class="n">${V.rep20.spearman.toFixed(2)}</td></tr>
    <tr><td>Flat multiple benchmark (median mcap/TVL), round 1 / LOO</td><td class="n">—</td><td class="n">${V.flat_benchmark.r1.med_ape_pct}% / ${V.flat_benchmark.loo.med_ape_pct}%</td><td class="n">x${V.flat_benchmark.r1.mult.toFixed(2)} / x${V.flat_benchmark.loo.mult.toFixed(2)}</td><td class="n">${V.flat_benchmark.r1.within_2x_pct}% / ${V.flat_benchmark.loo.within_2x_pct}%</td><td class="n">—</td><td class="n">${V.flat_benchmark.r1.spearman.toFixed(2)}</td></tr>
    </tbody></table>
    <p class="note">The stated range is cross-conformal (pooled out-of-fold residuals; nominal 80%). Round 3 is temporal: newer listings' values drift from older ones, so its coverage runs below nominal — reported, not hidden. Token values in this snapshot are genuinely dispersed (blind miss ~x3), which is why the board prints a range and a rank range instead of false precision.</p>
    <h3>Term ablations: kept or dropped on blind tests (median error / within-2x)</h3>
    <table><thead><tr><th>Candidate</th><th>Verdict</th><th class="n">Round 1</th><th class="n">Round 2</th><th class="n">20-split mean</th><th class="n">Leave-one-out</th></tr></thead><tbody>${ablations}</tbody></table>
    <h3>Launch odds: logistic model against the peer-share reading (blind Brier, lower is better)</h3>
    <table><thead><tr><th>Blind split</th><th class="n">Logistic Brier</th><th class="n">Peer-share Brier</th><th class="n">Base-rate Brier</th><th class="n">Logistic AUC</th><th class="n">Peer AUC</th></tr></thead><tbody>
    <tr><td>Slug-hash half (n=${o.hash_half.test_n})</td><td class="n">${o.hash_half.logistic_brier}</td><td class="n">${o.hash_half.peer_brier}</td><td class="n">${o.hash_half.base_brier}</td><td class="n">${o.hash_half.logistic_auc}</td><td class="n">${o.hash_half.peer_auc}</td></tr>
    <tr><td>Temporal, older to newer (n=${o.temporal.test_n})</td><td class="n">${o.temporal.logistic_brier}</td><td class="n">${o.temporal.peer_brier}</td><td class="n">—</td><td class="n">—</td><td class="n">—</td></tr>
    <tr><td>10 seeded halves (mean)</td><td class="n">${o.rep10_brier.logistic}</td><td class="n">${o.rep10_brier.peer}</td><td class="n">—</td><td class="n">—</td><td class="n">—</td></tr>
    </tbody></table>
    <p class="note">Odds weight farm expected value only. On blind priced peers, ranking by value × odds scored rank correlation ${o.ranking.value_x_odds_spearman} against ${o.ranking.value_only_spearman} for value alone, so the board keeps ranking by implied value. Odds are a cross-section propensity from one frozen snapshot: peers that launched are visible, peers that never will are not yet distinguishable.</p>
    <h3>Category offsets (fitted peers, log points, multiplier)</h3>
    <table><thead><tr><th>Category</th><th class="n">Fitted peers</th><th class="n">Offset</th><th class="n">Multiplier</th></tr></thead><tbody>${offsets}</tbody></table>
    <p class="note">Limits, stated plainly: the snapshot is one frozen DefiLlama fetch (${esc(R.as_of)}); the value model prices what a token would be worth if the protocol's record stayed as it is, not whether or when one launches; farm economics use a stated 0.005% wallet share and a gas table, so verdicts compare plans on one basis rather than promising returns.</p>
    </section>
    <section class="panel">${scatterHtml()}</section>
    <section class="panel">${valueHistHtml()}</section>
    <section class="panel">${residHistHtml()}</section>
    <section class="panel">${offsetChartHtml()}</section></div>`;
}

/** Compact proof strip on the board itself: lane accounting, blind-validation
 *  numbers and the kept/rejected term list in one paragraph, so the ranked
 *  table is never far from its evidence. Full tables live in the Method view. */
function evidenceHtml() {
  const kept = V.ablations.filter((a) => a.verdict === "kept").map((a) => a.name).join(", ");
  const dropped = V.ablations.filter((a) => a.verdict === "dropped" && !a.name.startsWith("placebo noise control"))
    .map((a) => `${a.name} (${a.r1_med_ape_pct}%→${a.rep20_med_ape_pct}%)`).join("; ");
  const lp = I.lanes.find((l) => l.id === "live_priced")?.count ?? "—";
  const lu = I.lanes.find((l) => l.id === "live_unpriced")?.count ?? "—";
  const r1 = V.holdout[0], r2 = V.holdout[1];
  const noiseN = V.ablations.filter((a) => a.name.startsWith("placebo noise control")).length;
  const laneSum = I.lanes.map((l) => l.count).join(" + ");
  const checksPass = I.self_checks.filter((c) => c.pass).length;
  return `<section class="panel" style="padding:var(--s3) var(--s4);margin-bottom:var(--s3)">
    <p class="note" style="margin:0"><b>Protocol accounting:</b> all ${I.protocols_read} protocols land in named lanes (${laneSum} = ${I.protocols_read}) — ${R.rows.length} ranked (${R.rows.filter((r) => r.watchlist).length} watchlist + early radar), ${lp} live priced, ${lu} live unpriced, ${R.set_aside.length} set aside with reasons (Ledger view). <b>Blind validation:</b> median error ${r1.med_ape_pct}% round 1, ${r2.med_ape_pct}% round 2, ${V.loo.med_ape_pct}% leave-one-out, ${V.rep20.med_ape_pct}% mean over ${V.rep20.splits} seeded splits vs flat-multiple ${V.flat_benchmark.loo.med_ape_pct}% LOO; odds Brier ${V.odds.hash_half.logistic_brier} vs peer-share ${V.odds.hash_half.peer_brier}. <b>Term ablation:</b> kept — ${kept}; tested and rejected — ${dropped}, plus ${noiseN} placebo noise controls — salted slug hashes offered as fake features, none beating the shipped fit on the repeat-split or leave-one-out legs. <b>In-page proof:</b> ${checksPass}/${I.self_checks.length} integrity checks pass and this page re-derives all ${R.rows.length} implied values from the shipped coefficients (${recomputeOk}/${R.rows.length} match). Full tables in the Method view.</p></section>`;
}

function ledgerHtml() {
  const lanes = I.lanes.map((l) => `<tr><td>${esc(l.label)}</td><td class="n">${l.count}</td><td class="muted">${esc(l.reason)}</td></tr>`).join("");
  const laneIds = ["All", ...new Set(R.set_aside.map((s) => s.lane))];
  const rows = R.set_aside.filter((s) => state.lane === "All" || s.lane === state.lane);
  const laneLabel = (id) => (I.lanes.find((l) => l.id === id) ?? {}).label ?? id;
  const body = rows.map((s) => `<tr><td>${esc(s.name)}</td><td>${esc(s.category ?? "Other")}</td><td class="n">${usd0(s.tvl_usd)}</td><td class="muted">${esc(laneLabel(s.lane))}</td></tr>`).join("");
  return `<section class="panel">
    <h2>The ${I.protocols_read}-protocol ledger</h2>
    <p class="note">Every protocol in the snapshot sits in exactly one lane; the lanes sum to ${I.protocols_read}. Ranked lanes hold the ${I.watchlist_size}-protocol house watchlist plus every eligible below-floor pre-token protocol. Protocols at or above the $${(R.floor_usd / 1e6).toFixed(0)}M floor that the house watchlist rule left out — wrapped or staked forms of traded tokens (the house names WBTC and USDT0), exchange and parent-linked products — are listed here with their TVL, never ranked as launch candidates.</p>
    <table><thead><tr><th>Lane</th><th class="n">Count</th><th>Rule</th></tr></thead><tbody>${lanes}</tbody></table>
    <h3>Set-aside protocols (${rows.length} shown)</h3>
    <div class="controls"><label>Lane<select id="lane">${laneIds.map((id) => `<option value="${esc(id)}" ${state.lane === id ? "selected" : ""}>${esc(id === "All" ? "All set-aside lanes" : laneLabel(id))}</option>`).join("")}</select></label></div>
    <table><thead><tr><th>Protocol</th><th>Category</th><th class="n">TVL</th><th>Lane</th></tr></thead><tbody>${body}</tbody></table>
  </section>`;
}

function liveHtml() {
  const body = R.live.map((r) => `<tr><td>${esc(r.name)}<br><span class="muted small">${esc(r.category ?? "Other")} · ${esc(r.chains.slice(0, 3).join(", "))}</span></td><td class="n">${usd0(r.tvl_usd)}</td><td class="n">${usd0(r.mcap_usd)}</td><td class="n">${r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + "x" : "—"}</td><td class="n ${r.change_7d !== null && r.change_7d < 0 ? "neg" : "pos"}">${pctPoints(r.change_7d)}</td></tr>`).join("");
  return `<section class="panel">
    <h2>Live tokens: the market's own values</h2>
    <p class="note">Protocols whose token already trades are never ranked as pre-token. The ${I.priced_peers} priced peers (${I.calibration_n} after exchange peers are set aside) fit the value model; the largest ${R.live_size} by market cap are shown here at the market's own value, with the mcap/TVL ratios the board's implied values are calibrated against.</p>
    <table><thead><tr><th>Protocol</th><th class="n">TVL</th><th class="n">Market cap</th><th class="n">Mcap/TVL</th><th class="n">7d</th></tr></thead><tbody>${body}</tbody></table>
  </section>`;
}

function render() {
  const view = state.view === "board" ? boardHtml() : state.view === "method" ? methodHtml() : state.view === "ledger" ? ledgerHtml() : liveHtml();
  main.innerHTML = coverHtml() + tabsHtml() + view +
    `<footer>Token Radar · model ${esc(R.model_version)} · snapshot ${esc(R.as_of)} · source: ${esc(R.source)} · implied values are this entry's fitted claim, not a make.fun claim. Board, validation and ledger recompute from the snapshot at run time; this page recomputes every row from the shipped coefficients (${recomputeOk}/${R.rows.length} match).</footer>`;
  main.setAttribute("aria-busy", "false");
  bind();
}

function bind() {
  main.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => { state.view = b.dataset.view; render(); }));
  const q = document.getElementById("q");
  if (q) q.addEventListener("input", () => { state.search = q.value; const pos = q.selectionStart; render(); const nq = document.getElementById("q"); nq.focus(); nq.setSelectionRange(pos, pos); });
  const cat = document.getElementById("cat");
  if (cat) cat.addEventListener("change", () => { state.category = cat.value; render(); });
  const verd = document.getElementById("verd");
  if (verd) verd.addEventListener("change", () => { state.verdict = verd.value; render(); });
  const wl = document.getElementById("wl");
  if (wl) wl.addEventListener("change", () => { state.watchlistOnly = wl.checked; render(); });
  const lane = document.getElementById("lane");
  if (lane) lane.addEventListener("change", () => { state.lane = lane.value; render(); });
  main.querySelectorAll("th.sortable").forEach((th) => th.addEventListener("click", () => {
    const key = th.dataset.sort;
    if (state.sortKey === key) state.sortDir = -state.sortDir; else { state.sortKey = key; state.sortDir = key === "rank" || key === "name" ? 1 : -1; }
    render();
  }));
  main.querySelectorAll("tr.row").forEach((tr) => {
    const open = () => { state.selected = tr.dataset.slug; render(); document.querySelector(".drawer")?.scrollIntoView({ behavior: "smooth", block: "start" }); };
    tr.addEventListener("click", open);
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
  });
  const csv = document.getElementById("csv");
  if (csv) csv.addEventListener("click", () => {
    const head = "rank,slug,name,category,tvl_usd,change_7d,age_days,implied_value_usd,value_low_usd,value_high_usd,launch_odds,expected_value_usd,net_per_hour_usd,verdict";
    const lines = filteredRows().map((r) => [r.rank, r.slug, `"${r.name.replace(/"/g, '""')}"`, r.category ?? "", r.tvl_usd, r.change_7d, r.age_days ?? "", r.implied_value_usd, r.value_low_usd, r.value_high_usd, r.propensity, r.expected_value_usd, r.net_per_hour_usd, `"${r.verdict.replace(/"/g, '""')}"`].join(","));
    const blob = new Blob([head + "\n" + lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "token-radar-board.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  });
}

render();
