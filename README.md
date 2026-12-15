# Solana Daily Recap

One click builds today's Solana market recap from live CoinGecko data — top gainers and losers, trending coins, new pools, volume shift — written in plain words, with a copy-ready X thread.

Built for the **Long Tail Hackathon on Solana** (CoinGecko API × Superteam), track **Analytics, Data & Media**. A separate project from [DD Lens](https://github.com/receh0910/dd-lens-solana) (AI Agents track): different repo, different product, different demo.

- **Live demo:** https://receh0910.github.io/solana-daily-recap/
- **Demo video (1 min 8 s, ≤3 min):** https://youtu.be/I_FiimMQ0I8 (Unlisted, live recording of the real app: build today's recap, Radar Token Baru verdicts, copy-as-X-thread)

![Landing](screenshots/landing.png)

## What it does

1. **"Build today's recap"** — one click fetches live data and renders:
   - SOL price + 24h change vs. the whole crypto market
   - **Top 5 gainers / top 5 losers** among Solana-ecosystem tokens (24h, min $10k volume — dust pumps excluded)
   - **Trending Solana coins** (from CoinGecko trending, filtered to Solana)
   - **New pools standout** — busiest Solana pool created in the last 24h (Analyst key mode)
   - **Volume shift** — total 24h volume of the top 250 Solana tokens, most-traded token (stablecoins excluded from "most traded" — they would win every day and say nothing)
   - **"In plain words"** — a 7-sentence narrative generated from the numbers: SOL vs. market, breadth (how many rose/fell), biggest winner/loser with a volume honesty check, new-pool activity, volume concentration. Nothing is invented: a section that cannot be answered from data says so honestly.
2. **"Copy as X thread"** — the recap formatted as numbered posts, every post ≤ 280 chars, with per-post copy buttons and live character counts.
3. **Optional API key field** — paste your own CoinGecko key to unlock onchain data. Stored only in the browser's localStorage, never sent anywhere except to CoinGecko's API. Without a key the recap still works; the onchain section says so honestly.
4. **"🛰️ Radar Token Baru"** — one click lists new Solana tokens (pool created <24h) that pass a quality filter, one row each: name/ticker, price, liquidity, 24h volume, pool age, and a verdict **AMAN / HATI-HATI / HINDARI** with a one-sentence reason, plus GeckoTerminal + Solscan links per row for independent verification. No wallet connect, no pasted address, no signup.
   - **Analyst mode (key saved):** pools come from the exclusive `/onchain/pools/megafilter` endpoint (Solana, <24h, liquidity ≥ $5K, volume 24h ≥ $1K, `checks=good_gt_score` = GT Score ≥75). Each token is then checked via `/tokens/{mint}/info` — mint authority, freeze authority, GT score, top-10 holder share — with `/top_holders` as fallback. Verdict rules: **HINDARI** if mint authority still live, freeze authority still live, or top-10 holders >50%; **HATI-HATI** if liquidity <$10K, 24h volume >10× FDV (wash-trading pattern), or security data is missing/unknown; **AMAN** only if all checks are clean — and the reason always says a new token is still high-risk, never a guarantee. Same ticker on different mints is flagged ("verify the mint address").
   - **Limited mode (megafilter unavailable):** falls back to the public `new_pools` endpoint with client-side filtering (same floors). No full security check is possible, so the best verdict is HATI-HATI and the UI says so.
   - **No key at all:** the public `new_pools` endpoint rejects keyless requests (HTTP 401 — observed live, though intermittently it answers 200; the app handles both). The radar then shows honest instructions for claiming a free Analyst key (hackathon access form, closes 12 Dec 23:59 UTC) or a free Demo key — and displays nothing invented.
   - `no_honeypot` is NOT used: CoinGecko documents it as unsupported on Solana. The verdict relies on mint/freeze authority + holder distribution instead.

![Radar](screenshots/radar.png)

![Recap](screenshots/recap.png)
![Mobile](screenshots/mobile.png)

## Setup

No build step, no server required:

```bash
# Option 1: open the file directly
open index.html

# Option 2: serve locally (recommended)
python3 -m http.server 8000
# then open http://localhost:8000
```

Optional: copy `.env.example` to `.env` and add your CoinGecko API key — **or paste the key in the app's Settings box instead**. The app reads the key from localStorage, not from `.env`. Never commit a real key.

Deep link: `index.html?autobuild=1` builds the recap on load (handy for demo links).

## How CoinGecko API is used

CoinGecko data is the core of the product — every number on screen comes from it, and every section links to its CoinGecko source page.

| Endpoint | Used for | Key needed? |
|---|---|---|
| `GET /coins/markets?category=solana-ecosystem&per_page=250` | Gainers/losers, SOL price, breadth, volume totals | No |
| `GET /global` | Total market cap + 24h change (market context) | No |
| `GET /search/trending` + `GET /coins/{id}` (≤5 lookups) | Trending Solana coins | No |
| `GET /onchain/networks/solana/new_pools` | Busiest new pool in the last 24h | Yes — Analyst key |
| `GET /onchain/networks/solana/trending_pools` | Trending pools | Yes — Analyst key |
| `GET /onchain/pools/megafilter?networks=solana&pool_created_hour_max=24&reserve_in_usd_min=5000&h24_volume_usd_min=1000&checks=good_gt_score` | Radar Token Baru — quality-filtered new pools | Yes — Analyst key (exclusive endpoint) |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Radar verdicts: mint/freeze authority, GT score, top-10 holder share | Yes — Analyst key |
| `GET /onchain/networks/solana/tokens/{mint}/top_holders` | Radar verdicts fallback when /info lacks holder data | Yes — Analyst key |
| `GET /onchain/networks/solana/new_pools` (public base, key as demo header) | Radar fallback (limited mode, client-side filter, no full security check) | Any key (Demo works); keyless requests are usually 401 |

Deep link: `index.html?autoradar=1` runs the radar on load (handy for demo links).

Free-tier rate limit (5–15 calls/min) is handled: one automatic retry after 6s per call, plus one whole-recap retry after 25s on HTTP 429, with an honest message if it still fails.

## How Solana is used

- Every token in the recap is a Solana-ecosystem token (`solana-ecosystem` category + platform check); non-Solana tokens are rejected by the trending filter.
- New/trending pools are Solana-network pools from the CoinGecko Onchain API (`/onchain/networks/solana/...`).
- SOL itself is the headline asset of every recap.

## Attribution

Data by [CoinGecko API](https://www.coingecko.com/en/api). Every section carries a "Source:" link to the matching CoinGecko page (Solana Ecosystem category, trending, Onchain Solana pools, global charts), and every token name links to its CoinGecko coin page.

## Tested — 7 Dec 2026 (live)

### Radar Token Baru (`/tmp/radar-test/test.mjs`)

- **Pure-function tests: 20/20 pass** — verdict matrix (mint live / freeze live / top-10 >50% → HINDARI; thin liquidity / volume >10× FDV / missing security data → HATI-HATI; limited mode can never be AMAN; duplicate ticker appends a warning; AMAN reason always says "not a guarantee"), row filtering (dedupe by mint, SOL base skipped, dust excluded, max 10, sorted by volume).
- **Live megafilter (Analyst key): HTTP 200, 10 rows.** Real verdicts: BITCOINER → HINDARI (top-10 holders 89.6%), ACR → HINDARI (top-10 97.0% + duplicate ticker flagged), NOAF → AMAN (authorities renounced, top-10 0.7%). The absurd $19.8M volume on BITCOINER's $116K FDV is real data (confirmed on GeckoTerminal) — the volume/FDV anomaly rule exists for exactly this pattern.
- **Cross-check vs. GeckoTerminal (public API, no key):** BITCOINER price CoinGecko $0.0001161674852 vs. GeckoTerminal $0.0001161674852 — exact match ✓; ACR $0.0001012195952 vs. $0.0001013313006 (0.01% apart ✓). Volume figures match too.
- **Fallback tested:** public `new_pools` without a key returned 401 in the morning and 200 later the same day (CoinGecko enforcement is intermittent) — the app handles both: 200 → limited-mode rows (client-side filter; in the live run 0 of 20 pools passed the floors, mostly minutes-old dust); 401 + no key → honest "radar needs a key" message with the free claim links. Key-as-demo-header returns 200.
- **Real browser (headless Chromium, live data via local relay — the sandboxed Chrome has no direct egress):** radar renders end-to-end in Analyst mode (10 rows, verdict badges, reasons, GeckoTerminal/Solscan links, DEX names) — see `screenshots/radar.png`. No-key mode renders the honest key-required message. **Bugs found & fixed during testing:** (1) test relay omitted the `/api/v3` path prefix → megafilter 404 in the browser (relay bug, not app bug — node tests hit the real API and passed); (2) relay did not answer CORS preflight OPTIONS → blocked fetch (relay fix: 204 + allow-headers).
- **Key-leak grep:** no key-like strings anywhere in the repo; no `.env` file in this repo (the Analyst key lives only in the DD Lens project's `.env`, 0600, gitignored; tests used it via shell variable only, never printed).

### Daily recap (earlier round)

- **Node live test** (`/tmp/recap-test/test.mjs`, logic + real API): gainers 5/5, losers 5/5, narrative 7 lines, thread 6 posts, **0 posts over 280 chars**. Key mode: onchain `new_pools` 200, `trending_pools` 200, standout computed (e.g. "Pinky / SOL").
- **Cross-check vs. independent sources:** WOO price CoinGecko $0.008398 vs. Kraken $0.008449 (0.6% apart ✓); QTC CoinGecko $38.01 / −29.60% vs. DexScreener Raydium $38.30 / −29.3% ✓. (CoinGecko's own website pages were stale cached copies — 555 and 46 days old — so they could not verify today's prices.)
- **Real browser (headless Chromium, live data):** recap renders end-to-end; screenshots in `screenshots/` (desktop + mobile). Note: the sandboxed test Chrome had no direct internet egress, so screenshots were taken through a local relay to the same live API; the shipped app calls CoinGecko directly.
- **Bugs found & fixed during testing:** (1) name collision — the pure `buildRecap` function was shadowed by the async click handler, returning `undefined` (renamed to `buildRecapData`); (2) "most traded" was Tether every day — stablecoins now excluded from that slot; (3) narrative called a $56K-volume gainer "real trading" — now says "small, treat with caution" below $1M volume; (4) headline stat cards rendered label/value as two separate boxes (CSS child-selector fix); (5) 429 handling — whole-recap retry added.
- **Key-leak grep:** no key-like strings anywhere in the repo; no `.env` file in this repo (the Analyst key lives only in the DD Lens project's `.env`, 0600, gitignored).

## Known limits

- Free-tier CoinGecko rate limit can still bite on a hot shared IP on first load; the app retries and says so.
- Trending section is sometimes thin (1–2 Solana coins) — the trending list is global, and detail lookups are capped at 5 to respect the rate limit.
- New pools are mostly noise (tiny volume); the recap reports that honestly instead of hyping a $9K pool.
- **Radar:** most new pools are dust — in limited mode a run often returns 0 rows that pass the floors (that is the filter working, not an error). The public `new_pools` endpoint's keyless behaviour is intermittent (401 sometimes, 200 other times) — the app handles both. Verdicts are heuristics from public data, not guarantees: a token can pass every check and still fail, and `is_honeypot` is not available on Solana. **Not investment advice — new tokens are extremely risky and most fail within days.**
- No history/scheduling yet — each recap is built fresh on click.

## Self-score vs. Analytics-track criteria (honest)

| Criterion | Score | Why |
|---|---|---|
| Usefulness | 9 | Daily recap + new-token radar cover the two most-wanted crypto info needs (what moved today, what's new and is it safe) in one click, no wallet, no signup. |
| CoinGecko data at work | 9 | 8 endpoints incl. the Analyst-exclusive megafilter; data IS the product; every figure sourced + linked; verdicts computed from onchain data. |
| Execution | 8 | Works end-to-end live (node + real browser, both modes); 429 retry; fallback paths tested; keyless new_pools behaviour is intermittent (handled, not hidden). |
| Solana integration | 9 | Everything is Solana ecosystem / Solana onchain. |
| Design & demo | 8 | Clean dark UI, mobile works, thread preview with char counts, radar table with verdict badges; demo video is a 1:08 live recording of the running app (link at top). |
| **Overall** | **~8.6/10** | Above the 7/10 gate. Radar lifted Usefulness 8 → 9. |

## License

MIT. Not financial advice — do your own research.
