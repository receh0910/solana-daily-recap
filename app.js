/* Solana Daily Recap — one-click daily market recap for Solana.
 * Data: CoinGecko API (free public endpoints work with no key;
 * onchain endpoints need the complimentary Analyst key).
 * Nothing is invented: every figure comes from the API. A section that
 * cannot be answered from data says so honestly instead of guessing.
 * Not financial advice.
 */
'use strict';

const CG_PUBLIC = 'https://api.coingecko.com/api/v3';
const CG_PRO = 'https://pro-api.coingecko.com/api/v3';
const LS_KEY = 'sdr_cg_key';
const VOL_FLOOR = 10000; // ignore dust pumps with <$10k 24h volume
/* Stablecoins dominate raw volume but say nothing about Solana trading
 * momentum, so "most traded" skips them (the totals still include them). */
const STABLE_IDS = new Set(['tether', 'usd-coin', 'dai', 'ethena-usde', 'paypal-usd', 'first-digital-usd', 'true-usd', 'usd1-wlfi', 'usds', 'usd-coin-wormhole', 'tether-wormhole']);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtUSD = (n, dp = 2) => {
  if (n == null || isNaN(n)) return '—';
  const max = (n !== 0 && Math.abs(n) < 1) ? 8 : dp;
  const min = Math.min(dp, max);
  return '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: max, minimumFractionDigits: min });
};
const fmtCompact = (n) => {
  if (n == null || isNaN(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return '$' + (n / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n.toFixed(0);
};
const fmtPct = (n) => n == null || isNaN(n) ? '—' : (n > 0 ? '+' : '') + n.toFixed(2) + '%';
const fmtNum = (n) => n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-US');
const cgCoinUrl = (id) => `https://www.coingecko.com/en/coins/${encodeURIComponent(id)}`;
const todayStr = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

function getKey() { try { return localStorage.getItem(LS_KEY) || ''; } catch { return ''; } }

/* One fetch helper. Without a key it uses the free public API; with a key it
 * uses the Pro base + header (needed for onchain endpoints). */
async function cg(path, { needKey = false } = {}) {
  const key = getKey();
  if (needKey && !key) { const e = new Error('API key required for onchain data'); e.code = 'NO_KEY'; throw e; }
  const base = key ? CG_PRO : CG_PUBLIC;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(base + path, { headers: key ? { 'x-cg-pro-api-key': key } : {} });
    if (res.status === 429 && attempt === 0) { await new Promise((r) => setTimeout(r, 6000)); continue; }
    if (res.status === 401 && key) {
      if (needKey) { const e = new Error('CoinGecko API key rejected (HTTP 401). Check the key in Settings — free data still works.'); e.code = 401; throw e; }
      const pub = await fetch(CG_PUBLIC + path);
      if (!pub.ok) { const e = new Error(`CoinGecko ${pub.status} on ${path}`); e.code = pub.status; e.path = path; throw e; }
      return pub.json();
    }
    if (!res.ok) {
      const e = new Error(`CoinGecko ${res.status} on ${path}`);
      e.code = res.status; e.path = path; throw e;
    }
    return res.json();
  }
}

const isSolanaCoin = (d) => !!d && ((d.platforms && d.platforms.solana) || d.asset_platform_id === 'solana' || d.id === 'solana');

/* ---- data fetching ---- */

async function fetchMarkets() {
  return cg('/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h');
}

async function fetchGlobal() {
  return cg('/global');
}

/* Trending coins from /search/trending, filtered to Solana. Detail lookups
 * are capped at 5 (free tier is rate-limited) and stop after 3 Solana hits. */
async function fetchTrendingSolana() {
  const t = await cg('/search/trending');
  const items = (t.coins || []).map((c) => c.item).filter(Boolean);
  const out = [];
  let checked = 0;
  for (const it of items) {
    if (out.length >= 3 || checked >= 5) break;
    checked++;
    try {
      const d = await cg(`/coins/${it.id}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false&sparkline=false`);
      if (isSolanaCoin(d)) out.push({ id: it.id, name: it.name, symbol: it.symbol, rank: d.market_cap_rank, price: d.market_data?.current_price?.usd, chg24h: d.market_data?.price_change_percentage_24h });
    } catch { /* skip coins whose detail lookup fails */ }
  }
  return out;
}

async function fetchOnchain() {
  const [fresh, trend] = await Promise.all([
    cg('/onchain/networks/solana/new_pools?include=base_token,quote_token&page=1', { needKey: true }),
    cg('/onchain/networks/solana/trending_pools?include=base_token,quote_token&page=1', { needKey: true }),
  ]);
  return { fresh: (fresh.data || []), trend: (trend.data || []) };
}

/* ---- Radar Token Baru: pools created <24h, quality-filtered ---- */

const RADAR_LIQ_MIN = 5000;    // megafilter + client-side floor: ignore dust
const RADAR_VOL_MIN = 1000;    // 24h volume floor
const RADAR_LIQ_CAUTION = 10000; // below this: thin liquidity -> HATI-HATI
const RADAR_MAX_ROWS = 10;
const RADAR_VOL_FDV_ANOMALY = 10; // 24h volume > 10x FDV is not normal trading

/* Megafilter is an Analyst-exclusive endpoint. checks=good_gt_score means
 * GT Score >= 75. no_honeypot is NOT supported on Solana, so it is never
 * used — token safety is checked separately via /tokens/{mint}/info. */
async function fetchRadarMega() {
  const q = new URLSearchParams({
    page: '1', networks: 'solana', pool_created_hour_max: '24',
    reserve_in_usd_min: String(RADAR_LIQ_MIN), h24_volume_usd_min: String(RADAR_VOL_MIN),
    checks: 'good_gt_score', include: 'base_token,quote_token,dex', sort: 'h24_volume_usd_desc',
  });
  return cg(`/onchain/pools/megafilter?${q}`, { needKey: true });
}

/* Fallback: public new_pools. The public endpoint rejects keyless requests
 * (HTTP 401 — verified live 7 Dec 2026), but the same key sent as a demo
 * header works, so this path still needs a key — just not Analyst tier.
 * No security checks are possible here; rows are labelled accordingly. */
async function fetchRadarFallback() {
  const key = getKey();
  const res = await fetch(`${CG_PUBLIC}/onchain/networks/solana/new_pools?include=base_token,quote_token&page=1`, {
    headers: key ? { 'x-cg-demo-api-key': key } : {},
  });
  if (!res.ok) { const e = new Error(`CoinGecko ${res.status} on new_pools`); e.code = res.status; throw e; }
  return res.json();
}

/* Token security, reusing the endpoints DD Lens proved: /info carries
 * mint_authority ('no' = renounced), freeze_authority, gt_score and the
 * top-10 holder share; /top_holders is only a fallback when /info lacks it.
 * Note: /info reports top_10 as a percentage number (e.g. 89.55 = 89.55%),
 * verified against the top_holders list (89.6% for the same token). */
async function fetchTokenSecurity(mint) {
  const out = { mintAuth: null, freezeAuth: null, gtScore: null, top10: null, ok: false };
  try {
    const j = await cg(`/onchain/networks/solana/tokens/${mint}/info`, { needKey: true });
    const a = j?.data?.attributes || {};
    out.mintAuth = a.mint_authority ?? null;
    out.freezeAuth = a.freeze_authority ?? null;
    out.gtScore = a.gt_score ?? null;
    const t10 = a.holders?.distribution_percentage?.top_10;
    out.top10 = t10 != null ? Number(t10) : null;
    out.ok = true;
  } catch { /* security info unavailable — verdict degrades honestly */ }
  if (out.top10 == null) {
    try {
      const h = await cg(`/onchain/networks/solana/tokens/${mint}/top_holders`, { needKey: true });
      const list = h?.data?.attributes?.holders;
      if (Array.isArray(list) && list.length) out.top10 = list.slice(0, 10).reduce((s, x) => s + Number(x.percentage || 0), 0);
    } catch { /* holder list unavailable */ }
  }
  return out;
}

function poolAgeHours(p) {
  const t = Date.parse(p.attributes?.pool_created_at || '');
  return isNaN(t) ? null : (Date.now() - t) / 3600000;
}

/* Pure: pools + sideloaded tokens -> short, deduped candidate rows.
 * Same mint twice = one row; SOL/stable base = skipped; dust filtered. */
function radarRows(pools, included) {
  const inc = {};
  for (const it of (included || [])) inc[it.id] = it.attributes;
  const seen = new Set();
  const rows = [];
  for (const p of (pools || [])) {
    const a = p.attributes || {};
    const base = inc[p.relationships?.base_token?.data?.id] || {};
    const dex = inc[p.relationships?.dex?.data?.id] || {};
    const addr = base.address || '';
    if (!addr || seen.has(addr)) continue;
    seen.add(addr);
    const sym = (base.symbol || '').toUpperCase();
    if (sym === 'SOL' || sym === 'WSOL') continue;
    const liq = parseFloat(a.reserve_in_usd) || 0;
    const vol = parseFloat(a.volume_usd?.h24) || 0;
    const price = parseFloat(a.base_token_price_usd) || null;
    const fdv = parseFloat(a.fdv_usd) || null;
    const ageH = poolAgeHours(p);
    if (ageH == null || ageH > 24 || liq < RADAR_LIQ_MIN || vol < RADAR_VOL_MIN || !price) continue;
    rows.push({
      poolAddr: a.address || '', mint: addr,
      name: base.name || a.name || sym, symbol: sym,
      price, liq, vol, fdv, ageH, dex: dex.name || '',
      createdAt: a.pool_created_at || '',
    });
  }
  rows.sort((x, y) => y.vol - x.vol);
  const bySym = {};
  for (const r of rows) (bySym[r.symbol] = bySym[r.symbol] || []).push(r);
  for (const r of rows) if ((bySym[r.symbol] || []).length > 1) r.dupTicker = true;
  return rows.slice(0, RADAR_MAX_ROWS);
}

/* Pure: verdict from one row + its security data (sec null = limited mode).
 * Honest by design: no check can produce AMAN without security data, and
 * AMAN is never a guarantee — new tokens fail most of the time. */
function verdictFor(r, sec) {
  let v;
  if (sec) {
    if (sec.mintAuth && sec.mintAuth !== 'no') v = { verdict: 'HINDARI', reason: 'Mint authority masih aktif — issuer bisa mencetak supply baru kapan saja.' };
    else if (sec.freezeAuth && sec.freezeAuth !== 'no') v = { verdict: 'HINDARI', reason: 'Freeze authority masih aktif — saldo holder bisa dibekukan issuer.' };
    else if (sec.top10 != null && sec.top10 > 50) v = { verdict: 'HINDARI', reason: `Top-10 holder menguasai ${sec.top10.toFixed(1)}% supply — risiko dump sangat tinggi.` };
  }
  if (!v && r.liq < RADAR_LIQ_CAUTION) v = { verdict: 'HATI-HATI', reason: `Likuiditas hanya ${fmtCompact(r.liq)} — harga mudah digerakkan dan sulit dijual dalam jumlah besar.` };
  if (!v && r.fdv && r.vol > RADAR_VOL_FDV_ANOMALY * r.fdv) v = { verdict: 'HATI-HATI', reason: `Volume 24j (${fmtCompact(r.vol)}) jauh di atas FDV (${fmtCompact(r.fdv)}) — pola tidak wajar, waspadai wash trading.` };
  if (!v && sec && !sec.ok) v = { verdict: 'HATI-HATI', reason: 'Data keamanan token tidak tersedia — vonis penuh tidak bisa dibuat.' };
  if (!v && sec && (sec.mintAuth == null || sec.freezeAuth == null)) v = { verdict: 'HATI-HATI', reason: 'Status otoritas mint/freeze tidak diketahui dari data CoinGecko.' };
  if (!v && sec && sec.top10 == null) v = { verdict: 'HATI-HATI', reason: 'Distribusi holder tidak diketahui — konsentrasi supply tidak bisa dinilai.' };
  if (!v && !sec) v = { verdict: 'HATI-HATI', reason: 'Angka tampak OK, tapi keamanan belum dicek — mode ini tanpa cek keamanan lengkap.' };
  if (!v) v = { verdict: 'AMAN', reason: `Mint & freeze authority sudah dicabut, top-10 holder hanya ${sec.top10 != null ? sec.top10.toFixed(1) + '%' : 'kecil'} — tapi token baru tetap berisiko tinggi, ini bukan jaminan aman.` };
  if (r.dupTicker) v = { ...v, reason: v.reason + ' Ada token lain dengan ticker sama — verifikasi alamat mint sebelum apa pun.' };
  return v;
}

function fmtAgeH(h) {
  if (h == null) return '—';
  if (h < 1) return Math.max(1, Math.round(h * 60)) + 'm';
  return Math.round(h) + 'h';
}

/* ---- recap building (pure: same input -> same recap) ---- */

function movers(markets) {
  const withChg = markets.filter((c) => c.price_change_percentage_24h != null && (c.total_volume || 0) >= VOL_FLOOR);
  const sorted = [...withChg].sort((a, b) => b.price_change_percentage_24h - a.price_change_percentage_24h);
  return {
    gainers: sorted.slice(0, 5),
    losers: sorted.slice(-5).reverse(),
    up: withChg.filter((c) => c.price_change_percentage_24h > 0).length,
    down: withChg.filter((c) => c.price_change_percentage_24h < 0).length,
    totalVol: markets.reduce((s, c) => s + (c.total_volume || 0), 0),
    biggestVol: [...markets].filter((c) => !STABLE_IDS.has(c.id)).sort((a, b) => (b.total_volume || 0) - (a.total_volume || 0))[0] || null,
  };
}

function newPoolStandout(pools) {
  const now = Date.now();
  const day = pools.filter((p) => {
    const t = Date.parse(p.attributes?.pool_created_at || '');
    return !isNaN(t) && now - t < 24 * 3600 * 1000;
  });
  const byVol = [...day].sort((a, b) => (parseFloat(b.attributes?.volume_usd?.h24) || 0) - (parseFloat(a.attributes?.volume_usd?.h24) || 0));
  return { count24h: day.length, top: byVol[0] || null };
}

function buildNarrative(r) {
  const lines = [];
  const sol = r.sol;
  const dir = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
  if (sol) lines.push(`Solana (SOL) is ${fmtUSD(sol.current_price)} today, ${dir(sol.price_change_percentage_24h)} ${fmtPct(sol.price_change_percentage_24h)} in the last 24 hours.`);
  if (r.globalChg != null && sol) {
    const g = r.globalChg;
    const cmp = sol.price_change_percentage_24h > g ? 'running ahead of' : sol.price_change_percentage_24h < g ? 'trailing' : 'moving with';
    lines.push(`The whole crypto market is ${dir(g)} ${fmtPct(g)} today, so Solana is ${cmp} the wider market.`);
  }
  lines.push(`Of the top 250 Solana tokens, ${r.movers.up} rose and ${r.movers.down} fell in the last 24 hours.`);
  if (r.movers.gainers[0]) {
    const g = r.movers.gainers[0];
    const volNote = (g.total_volume || 0) >= 1e6
      ? `, on ${fmtCompact(g.total_volume)} of volume — a move with real trading behind it, not just a thin pump.`
      : `, on only ${fmtCompact(g.total_volume)} of volume — small, so treat it with caution.`;
    lines.push(`The biggest winner is ${g.name} (${g.symbol.toUpperCase()}) at ${fmtPct(g.price_change_percentage_24h)}${volNote}`);
  }
  if (r.movers.losers[0]) {
    const l = r.movers.losers[0];
    lines.push(`The biggest loser is ${l.name} (${l.symbol.toUpperCase()}), ${fmtPct(l.price_change_percentage_24h)}.`);
  }
  if (r.onchain) {
    const s = r.onchainStandout;
    if (s.count24h === 0) lines.push('No new Solana pools were created in the last 24 hours.');
    else if (s.top) {
      const v = parseFloat(s.top.attributes?.volume_usd?.h24) || 0;
      const chg = parseFloat(s.top.attributes?.price_change_percentage?.h24);
      if (v < 10000) lines.push(`New pools are quiet today: ${s.count24h} new Solana pool${s.count24h > 1 ? 's' : ''} appeared, and the busiest did only ${fmtCompact(v)} in 24h volume.`);
      else lines.push(`The busiest new pool today is ${s.top.attributes.name} with ${fmtCompact(v)} in 24h volume${isNaN(chg) ? '' : ` (${fmtPct(chg)})`}.`);
    }
  } else {
    lines.push('Onchain pool data needs a CoinGecko Analyst API key — add one in Settings to unlock it. Nothing here is guessed.');
  }
  if (r.movers.biggestVol) {
    const b = r.movers.biggestVol;
    lines.push(`Most of today's Solana trading is still in ${b.name}: ${fmtCompact(b.total_volume)} of the ${fmtCompact(r.movers.totalVol)} traded across the top 250 tokens.`);
  }
  return lines;
}

function buildRecapData({ markets, global, trending, onchain }) {
  const m = movers(markets);
  const sol = markets.find((c) => c.id === 'solana') || null;
  const globalChg = global?.data?.market_cap_change_percentage_24h_usd ?? null;
  const globalMcap = global?.data?.total_market_cap?.usd ?? null;
  const onchainStandout = onchain ? newPoolStandout(onchain.fresh) : null;
  const recap = { date: todayStr(), sol, globalChg, globalMcap, movers: m, trending, onchain, onchainStandout, hasKey: !!getKey() };
  recap.narrative = buildNarrative(recap);
  return recap;
}

/* ---- X thread formatting (every post <= 280 chars) ---- */

function clampPost(text) {
  if (text.length <= 280) return text;
  return text.slice(0, 277).trimEnd() + '…';
}

function formatThread(r) {
  const posts = [];
  const solLine = r.sol ? `SOL ${fmtUSD(r.sol.current_price)} (${fmtPct(r.sol.price_change_percentage_24h)})` : 'SOL —';
  const marketLine = r.globalChg != null ? `Market ${fmtPct(r.globalChg)}` : '';
  posts.push(clampPost(`☀️ Solana Daily Recap — ${r.date}\n${solLine} · ${marketLine}\n${r.movers.up} of top 250 Solana tokens green today.`));
  if (r.movers.gainers.length) {
    const rows = r.movers.gainers.map((c) => `• ${c.symbol.toUpperCase()} ${fmtPct(c.price_change_percentage_24h)} (${fmtUSD(c.current_price)})`).join('\n');
    posts.push(clampPost(`🟢 Top gainers\n${rows}`));
  }
  if (r.movers.losers.length) {
    const rows = r.movers.losers.map((c) => `• ${c.symbol.toUpperCase()} ${fmtPct(c.price_change_percentage_24h)} (${fmtUSD(c.current_price)})`).join('\n');
    posts.push(clampPost(`🔴 Top losers\n${rows}`));
  }
  if (r.trending.length) {
    const rows = r.trending.map((c) => `• ${c.name} (${c.symbol.toUpperCase()})${c.chg24h != null ? ' ' + fmtPct(c.chg24h) : ''}`).join('\n');
    posts.push(clampPost(`🔥 Trending Solana\n${rows}`));
  }
  if (r.onchain && r.onchainStandout && r.onchainStandout.top) {
    const t = r.onchainStandout.top;
    const v = parseFloat(t.attributes?.volume_usd?.h24) || 0;
    posts.push(clampPost(`🆕 New pools\nBusiest new pool today: ${t.attributes.name} — ${fmtCompact(v)} in 24h volume.`));
  }
  const volLine = r.movers.biggestVol ? `Most traded: ${r.movers.biggestVol.name} (${fmtCompact(r.movers.biggestVol.total_volume)}).` : '';
  posts.push(clampPost(`📊 Volume\nTop 250 Solana tokens: ${fmtCompact(r.movers.totalVol)} in 24h.\n${volLine}\n\nData: CoinGecko API`));
  return posts.map((text, i) => ({ n: i + 1, total: posts.length, text }));
}

/* ---- rendering ---- */

let currentThread = [];

function moverRow(c) {
  const chg = c.price_change_percentage_24h;
  return `<tr><td><a href="${cgCoinUrl(c.id)}" target="_blank" rel="noopener">${esc(c.name)}</a> <span class="muted">${esc(c.symbol.toUpperCase())}</span></td><td>${fmtUSD(c.current_price)}</td><td class="chg ${chg >= 0 ? 'up' : 'down'}">${fmtPct(chg)}</td><td>${fmtCompact(c.total_volume)}</td></tr>`;
}

function renderRecap(r) {
  $('recapTitle').textContent = `Solana Daily Recap — ${r.date}`;
  $('headlineKv').innerHTML = `
    <div><div class="k">SOL price</div><div class="v">${r.sol ? fmtUSD(r.sol.current_price) : '—'}</div></div>
    <div><div class="k">SOL 24h</div><div class="v chg ${r.sol && r.sol.price_change_percentage_24h >= 0 ? 'up' : 'down'}">${r.sol ? fmtPct(r.sol.price_change_percentage_24h) : '—'}</div></div>
    <div><div class="k">Total market cap</div><div class="v">${fmtCompact(r.globalMcap)}</div></div>
    <div><div class="k">Market 24h</div><div class="v">${r.globalChg != null ? fmtPct(r.globalChg) : '—'}</div></div>
    <div><div class="k">Tokens up / down</div><div class="v">${r.movers.up} / ${r.movers.down}</div></div>`;
  $('narrative').textContent = r.narrative.join('\n\n');
  $('gainersTable').innerHTML = '<tr><th>Token</th><th>Price</th><th>24h</th><th>Volume</th></tr>' + r.movers.gainers.map(moverRow).join('') +
    '<tr><td colspan="4" class="muted">Only tokens with ≥ $10k 24h volume — dust pumps are excluded.</td></tr>';
  $('losersTable').innerHTML = '<tr><th>Token</th><th>Price</th><th>24h</th><th>Volume</th></tr>' + r.movers.losers.map(moverRow).join('') +
    '<tr><td colspan="4" class="muted">Only tokens with ≥ $10k 24h volume — dust dumps are excluded.</td></tr>';
  $('trendingList').innerHTML = r.trending.length
    ? r.trending.map((c) => `<a class="chip" href="${cgCoinUrl(c.id)}" target="_blank" rel="noopener">${esc(c.name)} <small>${esc(c.symbol.toUpperCase())}${c.chg24h != null ? ' · ' + fmtPct(c.chg24h) : ''}</small></a>`).join('')
    : '<span class="muted">No Solana coin in today\'s trending list, or the lookup failed — nothing invented.</span>';
  if (r.onchain) {
    const s = r.onchainStandout;
    const trend = (r.onchain.trend || []).slice(0, 3);
    $('poolsBox').innerHTML =
      (s.count24h === 0 ? '<p>No new Solana pools were created in the last 24 hours.</p>'
        : s.top ? `<p><strong>${esc(s.top.attributes.name)}</strong> — busiest new pool today, ${fmtCompact(parseFloat(s.top.attributes?.volume_usd?.h24) || 0)} in 24h volume. ${s.count24h} new pool${s.count24h > 1 ? 's' : ''} created in the last 24 hours.</p>`
        : '<p>New-pool data unavailable.</p>') +
      (trend.length ? `<p class="muted">Trending pools: ${trend.map((p) => esc(p.attributes.name) + ' (' + fmtCompact(parseFloat(p.attributes?.volume_usd?.h24) || 0) + ')').join(' · ')}</p>` : '');
  } else {
    $('poolsBox').innerHTML = '<p class="muted">Onchain pool data needs a CoinGecko Analyst API key (free for hackathon builders). Add it in Settings — the rest of the recap works without it.</p>';
  }
  $('volumeKv').innerHTML = `
    <div><div class="k">Top 250 Solana volume, 24h</div><div class="v">${fmtCompact(r.movers.totalVol)}</div></div>
    <div><div class="k">Most traded token</div><div class="v">${r.movers.biggestVol ? esc(r.movers.biggestVol.name) : '—'}</div></div>
    <div><div class="k">Its volume</div><div class="v">${r.movers.biggestVol ? fmtCompact(r.movers.biggestVol.total_volume) : '—'}</div></div>`;
  currentThread = formatThread(r);
  $('threadPreview').innerHTML = currentThread.map((p) => `
    <div class="thread-post">${esc(p.text)}
      <div class="meta"><span>${p.n}/${p.total} · ${p.text.length}/280 chars</span><button data-copy="${p.n - 1}">Copy post</button></div>
    </div>`).join('');
  $('threadPreview').querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    await copyText(currentThread[Number(b.dataset.copy)].text);
    b.textContent = 'Copied ✓';
    setTimeout(() => { b.textContent = 'Copy post'; }, 1500);
  }));
  $('recapCard').classList.remove('hidden');
  $('copyBtn').classList.remove('hidden');
  $('recapMeta').textContent = `Built from live CoinGecko data · ${r.date} · ${r.hasKey ? 'Analyst key mode (onchain included)' : 'Free data mode (onchain needs a key)'}`;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* fallback below */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove();
}

async function buildRecap() {
  const btn = $('buildBtn');
  btn.disabled = true;
  $('status').className = 'status';
  // Free CoinGecko tier is 5–15 calls/min: if the first attempt hits the
  // rate limit, wait out the window and try once more instead of failing.
  for (let round = 0; round < 2; round++) {
    $('status').textContent = round === 0 ? 'Fetching live CoinGecko data…' : 'CoinGecko rate limit — waiting 25s, then retrying…';
    try {
      const markets = await fetchMarkets();
      const global = await fetchGlobal().catch(() => null);
      const trending = await fetchTrendingSolana().catch(() => []);
      let onchain = null;
      if (getKey()) {
        try { onchain = await fetchOnchain(); } catch (e) { $('status').textContent = `Onchain data unavailable (${e.message}) — recap continues with free data.`; }
      }
      const recap = buildRecapData({ markets, global, trending, onchain });
      renderRecap(recap);
      $('status').textContent = 'Recap ready — check the numbers, then copy the thread.';
      btn.disabled = false;
      return;
    } catch (e) {
      if (e.code === 429 && round === 0) { await new Promise((r) => setTimeout(r, 25000)); continue; }
      $('status').className = 'status err';
      $('status').textContent = 'Could not build the recap: ' + (e.message || e) + (e.code === 429 ? ' (CoinGecko free-tier rate limit — wait a minute and try again.)' : '');
    }
  }
  btn.disabled = false;
}

/* ---- Radar Token Baru: rendering + one-click run ---- */

function radarRowHtml(r) {
  const cls = r.verdict === 'AMAN' ? 'safe' : r.verdict === 'HATI-HATI' ? 'caution' : 'avoid';
  const gt = `https://www.geckoterminal.com/solana/tokens/${r.mint}`;
  const scan = `https://solscan.io/token/${r.mint}`;
  return `<tr>
    <td><strong>${esc(r.name)}</strong> <span class="muted">${esc(r.symbol)}</span><br>
      <small><a href="${gt}" target="_blank" rel="noopener">GeckoTerminal</a> · <a href="${scan}" target="_blank" rel="noopener">Solscan</a>${r.dex ? ` · ${esc(r.dex)}` : ''}</small></td>
    <td>${fmtUSD(r.price)}</td>
    <td>${fmtCompact(r.liq)}</td>
    <td>${fmtCompact(r.vol)}</td>
    <td>${fmtAgeH(r.ageH)}</td>
    <td><span class="verdict ${cls}">${r.verdict}</span><span class="reason">${esc(r.reason)}</span></td>
  </tr>`;
}

function renderRadar(rows, mode) {
  const box = $('radarBox');
  const banner = mode === 'analyst'
    ? '<p><strong>Mode Analyst</strong> — vonis lengkap dari data onchain (mint/freeze authority, distribusi holder, GT Score ≥75 via megafilter).</p>'
    : '<p><strong>⚠️ Mode terbatas — tanpa cek keamanan lengkap.</strong> Hanya angka likuiditas/volume dari endpoint pool baru. Tidak ada vonis AMAN di mode ini; verifikasi sendiri sebelum apa pun.</p>';
  if (!rows.length) {
    box.innerHTML = banner + '<p class="muted">Tidak ada token baru yang lolos filter kualitas hari ini (pool &lt;24 jam, likuiditas ≥ $5K, volume 24j ≥ $1K). Itu kabar baik, bukan error — sebagian besar pool baru adalah debu.</p>';
    return;
  }
  const counts = rows.reduce((o, r) => { o[r.verdict] = (o[r.verdict] || 0) + 1; return o; }, {});
  box.innerHTML = banner +
    `<p>${rows.length} token baru lolos filter: ${counts['AMAN'] || 0} AMAN · ${counts['HATI-HATI'] || 0} HATI-HATI · ${counts['HINDARI'] || 0} HINDARI.</p>` +
    `<table><tr><th>Token</th><th>Price</th><th>Liquidity</th><th>Vol 24h</th><th>Pool age</th><th>Verdict</th></tr>${rows.map(radarRowHtml).join('')}</table>` +
    `<p class="src">Source: <a href="https://www.coingecko.com/en/chains/solana" target="_blank" rel="noopener">CoinGecko Onchain — Solana pools</a> · Tautan GeckoTerminal/Solscan di tiap baris untuk verifikasi mandiri.</p>` +
    `<p class="muted"><strong>Bukan saran investasi.</strong> Token baru sangat berisiko — sebagian besar gagal dalam hitungan hari. Vonis ini heuristik dari data publik, bukan jaminan. Selalu verifikasi tim, tokenomics, dan holder sendiri.</p>`;
}

function renderRadarNoKey() {
  $('radarBox').innerHTML = `<p><strong>Radar butuh kunci API CoinGecko.</strong> Endpoint pool baru tidak bisa diakses tanpa kunci — CoinGecko mengembalikan HTTP 401 untuk permintaan tanpa kunci (dicek langsung 7 Des 2026).</p>
  <p>Cara gratis: klaim kunci Analyst untuk builder hackathon lewat <a href="https://tally.so/r/4arjxO" target="_blank" rel="noopener">form akses</a> (tutup 12 Des 23:59 UTC), atau buat kunci Demo gratis di <a href="https://www.coingecko.com/en/api/pricing" target="_blank" rel="noopener">CoinGecko API</a>, lalu tempel di Settings di bawah. Tanpa kunci, radar tidak menampilkan apa pun — tidak ada data yang ditebak.</p>`;
}

async function runRadar() {
  const btn = $('radarBtn');
  btn.disabled = true;
  $('radarStatus').className = 'status';
  $('radarStatus').textContent = 'Mencari pool baru Solana…';
  try {
    let mode = 'analyst';
    let pools = null, included = null;
    // Megafilter first (full verdicts). One retry on 429.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const j = await fetchRadarMega();
        pools = j.data || []; included = j.included || [];
        break;
      } catch (e) {
        if (e.code === 429 && attempt === 0) { $('radarStatus').textContent = 'CoinGecko rate limit — waiting 25s, then retrying…'; await new Promise((r) => setTimeout(r, 25000)); continue; }
        if (e.code === 'NO_KEY' || e.code === 401 || e.code === 403) {
          try {
            const j = await fetchRadarFallback();
            pools = j.data || []; included = j.included || []; mode = 'limited';
          } catch (e2) {
            if (!getKey()) { renderRadarNoKey(); $('radarStatus').textContent = 'Radar butuh kunci API — lihat penjelasan di atas.'; btn.disabled = false; return; }
            throw e2;
          }
          break;
        }
        throw e;
      }
    }
    let rows = radarRows(pools, included);
    if (mode === 'analyst' && rows.length) {
      const secs = await Promise.all(rows.map((r) => fetchTokenSecurity(r.mint)));
      rows = rows.map((r, i) => ({ ...r, sec: secs[i], ...verdictFor(r, secs[i]) }));
    } else {
      rows = rows.map((r) => ({ ...r, sec: null, ...verdictFor(r, null) }));
    }
    renderRadar(rows, mode);
    $('radarStatus').textContent = rows.length
      ? `Radar selesai — ${rows.length} token lolos filter. ${mode === 'limited' ? 'Mode terbatas: tanpa cek keamanan lengkap.' : 'Vonis lengkap dari data onchain.'}`
      : 'Radar selesai — tidak ada token baru yang lolos filter hari ini.';
  } catch (e) {
    $('radarStatus').className = 'status err';
    $('radarStatus').textContent = 'Radar gagal: ' + (e.message || e) + (e.code === 429 ? ' (CoinGecko free-tier rate limit — tunggu sebentar dan coba lagi.)' : '');
  }
  btn.disabled = false;
}

/* ---- settings: optional API key, browser-only ---- */

function refreshKeyPill() {
  const on = !!getKey();
  $('keyPill').textContent = on ? 'Analyst key saved ✓ — onchain data unlocked' : 'No API key — free data mode';
  $('keyPill').classList.toggle('on', on);
}

$('buildBtn').addEventListener('click', buildRecap);
$('radarBtn').addEventListener('click', runRadar);
$('copyBtn').addEventListener('click', async () => {
  if (!currentThread.length) return;
  const full = currentThread.map((p) => `${p.n}/${p.total}\n${p.text}`).join('\n\n— — —\n\n');
  await copyText(full);
  $('copyBtn').textContent = 'Copied ✓';
  setTimeout(() => { $('copyBtn').textContent = '📋 Copy as X thread'; }, 2000);
});
$('saveKey').addEventListener('click', () => {
  const v = $('apiKey').value.trim();
  if (!v) { $('keyStatus').textContent = 'Paste a key first.'; return; }
  try { localStorage.setItem(LS_KEY, v); } catch { /* storage unavailable */ }
  $('apiKey').value = ''; refreshKeyPill();
  $('keyStatus').textContent = 'Key saved in this browser only.';
});
$('clearKey').addEventListener('click', () => {
  try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
  refreshKeyPill(); $('keyStatus').textContent = 'Key removed.';
});
$('testKey').addEventListener('click', async () => {
  const k = $('apiKey').value.trim() || getKey();
  if (!k) { $('keyStatus').textContent = 'No key to test — paste one or save one first.'; return; }
  $('keyStatus').textContent = 'Testing key…';
  try {
    const res = await fetch(`${CG_PRO}/onchain/networks/solana/trending_pools?page=1`, { headers: { 'x-cg-pro-api-key': k } });
    if (res.ok) { $('keyStatus').textContent = 'Key works — onchain data is available.'; if ($('apiKey').value.trim()) $('saveKey').click(); }
    else if (res.status === 401) $('keyStatus').textContent = 'Key rejected (401). Check the key — free data still works.';
    else $('keyStatus').textContent = `CoinGecko returned ${res.status}. Try again in a minute.`;
  } catch (e) { $('keyStatus').textContent = 'Network error while testing the key: ' + (e.message || e); }
});

refreshKeyPill();

/* Deep link: ?autobuild=1 builds the recap on load (demo links, screenshots). */
if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('autobuild') === '1') {
  buildRecap();
}

/* Deep link: ?autoradar=1 runs the radar on load (demo links, screenshots). */
if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('autoradar') === '1') {
  runRadar();
}

/* Exported for node-based tests (no DOM needed for these). */
if (typeof module !== 'undefined') module.exports = { buildRecapData, formatThread, movers, newPoolStandout, verdictFor, radarRows, poolAgeHours, fmtAgeH };
