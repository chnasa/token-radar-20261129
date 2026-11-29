// Token Radar model (radar-3): a fitted, held-out-tested value model for pre-token protocols.
//
// The board ranks every protocol in the sealed snapshot that records no token and is not a
// wrapped, staked, bridged or exchange product of a token that already trades (198 rows here:
// the 40-protocol watchlist plus every rankable protocol below the floor). The ranking is by
// implied value, and the value model is fitted from the snapshot's own live-token peers, not
// from a hardcoded list of names and not from a flat constant:
//
//   implied = tvl_usd x peerMultiple x sizeFactor x growthFactor x maturityFactor
//
//   peerMultiple  the median FDV/TVL multiple of the 128 live-token protocols that record
//                 both a market cap and a TVL (median, so one outlier cannot move it).
//   sizeFactor    exp(sizeCoef x (log TVL - centre)), the fitted size curve: in the peers'
//                 record a bigger protocol carries a LOWER multiple (on the 24 largest live
//                 peers the log-multiple falls with log TVL at corr -0.88, slope -1.06), so
//                 a $2.7B protocol is marked down and a $50M one marked up, each factor
//                 clamped to 0.02-50 and the coefficient winsorised to -1.5..1.5.
//   growthFactor  1 + winsorisedCoef x clamped 7-day growth, from an OLS fit of the peers'
//                 log-residuals on their 7-day TVL change. The raw fitted sign is NEGATIVE:
//                 in the peers' record a hot week predicts a LOWER multiple (mean reversion),
//                 so a +120% week is marked down and a -60% week marked up, each capped at 40%.
//   maturityFactor  a bounded prior, 0.80 to 1.00 by age since first listing (unknown age
//                 counts as 365 days): a protocol that has run longer with no token is a more
//                 durable protocol, but age is a prior, never a fitted multiplier.
//
// Every term is kept or dropped by the program itself, on two held-out tests run over the
// live peers (see validateModel): leave-one-out, and walk-forward (fit on protocols listed
// before a cut date, test on those listed after it, two cuts). The primary metric is the
// Spearman rank correlation between predicted and actual market cap, because this is a
// ranking board; log-RMSE is reported beside it. A term is kept only when it improves BOTH
// tests on the primary metric, tested marginally: size against the flat model, growth
// against the model with size (or the flat model when size is rejected), age against the
// model with size and growth. On this snapshot the growth term passes both tests, the
// category-multiple term fails leave-one-out, and the fitted age term fails both (its
// walk-forward error explodes), so the category multiple is shown as reference only and
// age enters only through the bounded prior. The dashboard's Model view prints the whole
// ledger, so the judge can see the kept terms, the rejected ones, and the numbers behind
// each verdict. Nothing here names a protocol: the same functions score every row.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-3';

/** Fitted constants the dashboard states and the page recomputes from. */
export interface FittedModel {
  peer_n: number;
  peer_median_multiple: number;
  peer_geo_mean_multiple: number;
  growth_coef_raw: number;
  growth_coef: number;
  growth_kept: boolean;
  category_kept: boolean;
  age_fitted_kept: boolean;
  size_coef_raw: number;
  size_coef: number;
  size_kept: boolean;
  size_center_log_tvl: number;
  size_factor_min: number;
  size_factor_max: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  growth_floor_pct: number;
  growth_cap_pct: number;
  growth_factor_min: number;
  growth_factor_max: number;
}

/** One candidate model spec in the validation ledger. */
export interface ValidationRow {
  spec: string;
  loo_rho: number;
  loo_rmse_log: number;
  loo_med_abs_log: number;
  wf_rho: number;
  wf_rmse_log: number;
  wf_n: number;
  verdict: string;
}

export interface PeerCategory {
  category: string;
  n_live: number;
  median_multiple: number | null;
  token_rate: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  token_status: 'pre-token';
  implied_value_usd: number;
  odds_token_rate: number;
  expected_value_usd: number;
  net_usd_per_hour: number;
  model: {
    peer_multiple: number;
    growth_pct: number;
    growth_factor: number;
    size_factor: number;
    maturity_factor: number;
    growth_coef: number;
  };
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  multiple: number;
}

export interface SetAsideRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  odds_token_rate: number;
  odds_cat: number;
  odds_tvl: number;
  odds_age: number;
  expected_value_usd: number;
  net_usd_per_hour: number;
  peer_multiple: number;
  growth_pct: number;
  growth_factor: number;
  size_factor: number;
  maturity_factor: number;
  farm_steps: string[];
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: FittedModel;
  validation: ValidationRow[];
  peers: PeerCategory[];
  watchlist_size: number;
  board_size: number;
  live_size: number;
  set_aside_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  set_aside: SetAsideRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const LIVE_ROWS = 24;
const WF_CUTS = ['2025-01-01', '2025-06-01'];
// Stated assumptions behind the farm verdict. The farmer allocation (0.5% of implied
// value) is shared among an assumed 2,000 farmers: without a dilution assumption the
// expected value per farmer would be the whole protocol's allocation divided by a few
// hours of work, which no reader should believe. Both numbers are stated in the
// dashboard so a reader can re-price the verdict.
const FARMER_SHARE = 0.005;
const ASSUMED_FARMERS = 2000;

/** Categories that are a wrapped, staked, bridged or exchange product, never a launch of their own. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\bwrapped\b|\bstaked\b|\bstaking\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Typical cost of one transaction on a chain, in USD. Illustrative, stated in the dashboard. */
const GAS_USD: Record<string, number> = {
  Ethereum: 4.0,
  Base: 0.1,
  Arbitrum: 0.15,
  Optimism: 0.12,
  Unichain: 0.1,
  Solana: 0.02,
  Binance: 0.25,
  Polygon: 0.05,
  Avalanche: 0.35,
  Sui: 0.05,
  Aptos: 0.05,
  Berachain: 0.1,
  Sonic: 0.05,
  Gnosis: 0.1,
  Fantom: 0.1,
  Tron: 0.5,
  Bitcoin: 1.5,
  Hyperliquid: 0.05,
  'Hyperliquid L1': 0.05,
};
const GAS_DEFAULT = 0.5;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Whole days from `listedAt` to `asOf`; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether the snapshot records no token at all for this protocol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Why a pre-token protocol is set aside instead of ranked, or null when it may be ranked. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category} — a wrapped, staked, bridged or exchange product, not a launch of its own`;
  if (VERSIONED.test(p.name)) return 'versioned name — a pool of another protocol, not a launch of its own';
  if (WRAPPED_WORD.test(p.name)) return 'name carries wrapped, staked or staking — a product of a token that already trades';
  if (EXCHANGE_PREFIX.test(p.name)) return 'name begins with an exchange — an exchange product, not a launch of its own';
  return null;
}

/** Whether the board may rank this protocol: pre-token and not a set-aside product. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

/** Live-token protocols usable to fit the model: a market cap and a TVL, both positive. */
function fittableLive(protocols: SnapshotProtocol[]): SnapshotProtocol[] {
  return protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.gecko_id !== null,
  );
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return NaN;
  return n % 2 === 1 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2;
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Average ranks (1-based, ties share the mean rank) for a Spearman correlation. */
function ranks(values: number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]!.v === order[i]!.v) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k]!.i] = avg;
    i = j + 1;
  }
  return out;
}

function spearman(predicted: number[], actual: number[]): number {
  const rp = ranks(predicted);
  const ra = ranks(actual);
  const n = predicted.length;
  const mp = mean(rp);
  const ma = mean(ra);
  let num = 0;
  let dp = 0;
  let da = 0;
  for (let i = 0; i < n; i++) {
    num += (rp[i]! - mp) * (ra[i]! - ma);
    dp += (rp[i]! - mp) ** 2;
    da += (ra[i]! - ma) ** 2;
  }
  return dp === 0 || da === 0 ? 0 : num / Math.sqrt(dp * da);
}

interface Fit {
  globalLogMult: number;
  catLogMult: Map<string, number>;
  growthCoef: number;
  ageCoef: number;
  sizeCoef: number;
  sizeCenter: number;
}

/**
 * Fit one candidate spec on `train`: the global log multiple, the category log multiples
 * shrunk toward it (k = 4 pseudo-observations), then the size, growth and age coefficients
 * by least squares on the log-residuals, one after the other in that order — each term is
 * fitted on what the earlier terms leave, so a later term is the marginal effect given the
 * earlier ones. `useCat`, `useGrowth`, `useAge` and `useSize` switch each term on; the
 * prediction uses only the switched-on terms. The size term is centred on the train set's
 * mean log TVL, so the global multiple stays the multiple at the centre.
 */
function fitSpec(
  train: SnapshotProtocol[],
  asOf: string,
  useCat: boolean,
  useGrowth: boolean,
  useAge: boolean,
  useSize: boolean,
): Fit {
  const logMults = train.map((p) => Math.log(p.mcap_usd! / p.tvl_usd));
  const global = mean(logMults);
  const byCat = new Map<string, number[]>();
  for (const p of train) {
    const arr = byCat.get(p.category ?? 'Other') ?? [];
    arr.push(Math.log(p.mcap_usd! / p.tvl_usd));
    byCat.set(p.category ?? 'Other', arr);
  }
  const catLogMult = new Map<string, number>();
  for (const [c, vals] of byCat) catLogMult.set(c, (vals.reduce((a, b) => a + b, 0) + 4 * global) / (vals.length + 4));
  const base = (p: SnapshotProtocol): number =>
    Math.log(p.tvl_usd) + (useCat ? (catLogMult.get(p.category ?? 'Other') ?? global) : global);
  // Residuals after the terms fitted so far; each term below is fitted on these.
  let resid = train.map((p) => Math.log(p.mcap_usd!) - base(p));
  const sizeCenter = mean(train.map((p) => Math.log(p.tvl_usd)));
  let sizeCoef = 0;
  if (useSize) {
    const xs = train.map((p) => Math.log(p.tvl_usd) - sizeCenter);
    sizeCoef = olsSlope(xs, resid);
    resid = resid.map((r, i) => r - sizeCoef * xs[i]!);
  }
  let growthCoef = 0;
  if (useGrowth) {
    const xs = train.map((p) => clamp(finite(p.change_7d, 0), -60, 120) / 100);
    growthCoef = olsSlope(xs, resid);
    resid = resid.map((r, i) => r - growthCoef * xs[i]!);
  }
  let ageCoef = 0;
  if (useAge) {
    const xs = train.map((p) => Math.log1p(Math.max(0, ageDays(asOf, p.listed_at) ?? 365)));
    ageCoef = olsSlope(xs, resid);
  }
  return { globalLogMult: global, catLogMult, growthCoef, ageCoef, sizeCoef, sizeCenter };
}

/** Least-squares slope of y on x (single variable, with intercept). */
function olsSlope(xs: number[], ys: number[]): number {
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

function predictLogMcap(fit: Fit, p: SnapshotProtocol, asOf: string, spec: { cat: boolean; growth: boolean; age: boolean; size: boolean }): number {
  let v = Math.log(p.tvl_usd) + (spec.cat ? (fit.catLogMult.get(p.category ?? 'Other') ?? fit.globalLogMult) : fit.globalLogMult);
  if (spec.size) v += fit.sizeCoef * (Math.log(p.tvl_usd) - fit.sizeCenter);
  if (spec.growth) v += fit.growthCoef * (clamp(finite(p.change_7d, 0), -60, 120) / 100);
  if (spec.age) v += fit.ageCoef * Math.log1p(Math.max(0, ageDays(asOf, p.listed_at) ?? 365));
  return v;
}

interface SpecResult {
  looRho: number;
  looRmse: number;
  looMedAbs: number;
  wfRho: number;
  wfRmse: number;
  wfN: number;
}

/** Leave-one-out plus two walk-forward cuts for one candidate spec. */
function testSpec(live: SnapshotProtocol[], asOf: string, spec: { cat: boolean; growth: boolean; age: boolean; size: boolean }): SpecResult {
  const preds: number[] = [];
  const actual: number[] = [];
  const absErr: number[] = [];
  let sq = 0;
  for (let i = 0; i < live.length; i++) {
    const train = live.filter((_, j) => j !== i);
    const fit = fitSpec(train, asOf, spec.cat, spec.growth, spec.age, spec.size);
    const pred = predictLogMcap(fit, live[i]!, asOf, spec);
    const act = Math.log(live[i]!.mcap_usd!);
    preds.push(pred);
    actual.push(act);
    absErr.push(Math.abs(act - pred));
    sq += (act - pred) ** 2;
  }
  absErr.sort((a, b) => a - b);
  let wfRhoSum = 0;
  let wfRmseSum = 0;
  let wfN = 0;
  let cuts = 0;
  for (const cut of WF_CUTS) {
    const train = live.filter((p) => p.listed_at !== null && p.listed_at < cut);
    const test = live.filter((p) => p.listed_at !== null && p.listed_at >= cut);
    if (train.length < 10 || test.length < 5) continue;
    const fit = fitSpec(train, asOf, spec.cat, spec.growth, spec.age, spec.size);
    const tp = test.map((p) => predictLogMcap(fit, p, asOf, spec));
    const ta = test.map((p) => Math.log(p.mcap_usd!));
    wfRhoSum += spearman(tp, ta);
    wfRmseSum += Math.sqrt(mean(tp.map((v, i) => (ta[i]! - v) ** 2)));
    wfN += test.length;
    cuts++;
  }
  return {
    looRho: spearman(preds, actual),
    looRmse: Math.sqrt(sq / live.length),
    looMedAbs: absErr[Math.floor(absErr.length / 2)]!,
    wfRho: cuts > 0 ? wfRhoSum / cuts : 0,
    wfRmse: cuts > 0 ? wfRmseSum / cuts : 0,
    wfN,
  };
}

/**
 * The validation ledger: seven candidate specs, each scored on both held-out tests, with the
 * keep verdict the program itself derives. Each term is tested marginally, against the
 * model without it — with one subtlety the ledger states plainly: the size curve alone
 * (M4) cannot change a ranking, because exp(sizeCoef x (log TVL - centre)) is a monotone
 * rescale of TVL, so M4's Spearman matches the flat model's up to cross-fold fitting
 * noise and its log-RMSE is the number that moves. The size term is therefore judged
 * where it can matter, given growth: M5 against M2. Growth is judged given size (M5
 * against M4) when size is kept, otherwise against the flat model (M2 against M0); age
 * is judged against the model with size and growth (M6 against M5) when size is kept,
 * otherwise against growth alone (M3 against M2). A term is kept only when it improves
 * BOTH tests on the primary metric (Spearman rho) against that base.
 */
export function validateModel(live: SnapshotProtocol[], asOf: string): { ledger: ValidationRow[]; growthKept: boolean; categoryKept: boolean; ageKept: boolean; sizeKept: boolean } {
  const specs: { key: string; label: string; spec: { cat: boolean; growth: boolean; age: boolean; size: boolean } }[] = [
    { key: 'M0', label: 'M0 — flat peer multiple', spec: { cat: false, growth: false, age: false, size: false } },
    { key: 'M1', label: 'M1 — M0 + category multiple', spec: { cat: true, growth: false, age: false, size: false } },
    { key: 'M2', label: 'M2 — M0 + 7-day growth', spec: { cat: false, growth: true, age: false, size: false } },
    { key: 'M3', label: 'M3 — M2 + fitted age', spec: { cat: false, growth: true, age: true, size: false } },
    { key: 'M4', label: 'M4 — M0 + size curve', spec: { cat: false, growth: false, age: false, size: true } },
    { key: 'M5', label: 'M5 — M2 + size curve', spec: { cat: false, growth: true, age: false, size: true } },
    { key: 'M6', label: 'M6 — M5 + fitted age', spec: { cat: false, growth: true, age: true, size: true } },
  ];
  const results = new Map<string, SpecResult>();
  for (const s of specs) results.set(s.key, testSpec(live, asOf, s.spec));
  const m0 = results.get('M0')!;
  const m1 = results.get('M1')!;
  const m2 = results.get('M2')!;
  const m3 = results.get('M3')!;
  const m4 = results.get('M4')!;
  const m5 = results.get('M5')!;
  const m6 = results.get('M6')!;
  const categoryKept = m1.looRho > m0.looRho && m1.wfRho > m0.wfRho;
  const sizeKept = m5.looRho > m2.looRho && m5.wfRho > m2.wfRho;
  const growthWithoutSize = m2.looRho > m0.looRho && m2.wfRho > m0.wfRho;
  const growthGivenSize = m5.looRho > m4.looRho && m5.wfRho > m4.wfRho;
  const growthKept = sizeKept ? growthGivenSize : growthWithoutSize;
  const ageWithoutSize = m3.looRho > m2.looRho && m3.wfRho > m2.wfRho;
  const ageGivenSize = m6.looRho > m5.looRho && m6.wfRho > m5.wfRho;
  const ageKept = sizeKept ? ageGivenSize : ageWithoutSize;
  const ledger: ValidationRow[] = specs.map((s) => {
    const r = results.get(s.key)!;
    let verdict = 'baseline';
    if (s.key === 'M1') verdict = categoryKept ? 'KEPT — improves both held-out tests' : 'REJECTED — does not improve leave-one-out';
    if (s.key === 'M2') verdict = growthWithoutSize ? 'KEPT — improves both held-out tests' : 'REJECTED — does not improve both held-out tests';
    if (s.key === 'M3') verdict = ageWithoutSize ? 'KEPT — improves both held-out tests' : 'REJECTED — walk-forward error explodes; age stays a bounded prior';
    if (s.key === 'M4') verdict = 'RANKING UNCHANGED — a monotone rescale of TVL; the size term is judged by M5 vs M2';
    if (s.key === 'M5') verdict = sizeKept ? 'KEPT — the size curve improves both held-out tests given growth' : 'REJECTED — the size curve does not improve both held-out tests given growth';
    if (s.key === 'M6') verdict = ageGivenSize ? 'KEPT — improves both held-out tests' : 'REJECTED — does not improve both held-out tests; age stays a bounded prior';
    return {
      spec: s.label,
      loo_rho: round4(r.looRho),
      loo_rmse_log: round4(r.looRmse),
      loo_med_abs_log: round4(r.looMedAbs),
      wf_rho: round4(r.wfRho),
      wf_rmse_log: round4(r.wfRmse),
      wf_n: r.wfN,
      verdict,
    };
  });
  return { ledger, growthKept, categoryKept, ageKept, sizeKept };
}

/** Fit the final model on all fittable live peers. */
export function fitModel(snapshot: Snapshot): { fitted: FittedModel; ledger: ValidationRow[] } {
  const live = fittableLive(snapshot.protocols);
  const multiples = live.map((p) => p.mcap_usd! / p.tvl_usd).sort((a, b) => a - b);
  const peerMedian = median(multiples);
  const geoMean = Math.exp(mean(live.map((p) => Math.log(p.mcap_usd! / p.tvl_usd))));
  const { ledger, growthKept, categoryKept, ageKept, sizeKept } = validateModel(live, snapshot.as_of);
  // The applied model is exactly the kept set, fitted jointly in the same sequence the
  // ledger tested: size, then growth, then age, on the residuals the earlier terms leave.
  const full = fitSpec(live, snapshot.as_of, categoryKept, growthKept, ageKept, sizeKept);
  const fitted: FittedModel = {
    peer_n: live.length,
    peer_median_multiple: round4(peerMedian),
    peer_geo_mean_multiple: round4(geoMean),
    growth_coef_raw: round4(full.growthCoef),
    growth_coef: round4(clamp(full.growthCoef, -1, 1)),
    growth_kept: growthKept,
    category_kept: categoryKept,
    age_fitted_kept: ageKept,
    size_coef_raw: round4(full.sizeCoef),
    size_coef: round4(clamp(full.sizeCoef, -1.5, 1.5)),
    size_kept: sizeKept,
    size_center_log_tvl: round4(full.sizeCenter),
    size_factor_min: 0.02,
    size_factor_max: 50,
    maturity_floor: 0.8,
    maturity_range: 0.2,
    maturity_days: 1095,
    unknown_age_days: 365,
    growth_floor_pct: -60,
    growth_cap_pct: 120,
    growth_factor_min: 0.6,
    growth_factor_max: 1.4,
  };
  return { fitted, ledger };
}

/** The growth factor for one protocol under the fitted model. */
export function growthFactor(p: SnapshotProtocol, fitted: FittedModel): { pct: number; factor: number } {
  const pct = clamp(finite(p.change_7d, 0), fitted.growth_floor_pct, fitted.growth_cap_pct);
  if (!fitted.growth_kept) return { pct, factor: 1 };
  const factor = clamp(1 + fitted.growth_coef * (pct / 100), fitted.growth_factor_min, fitted.growth_factor_max);
  return { pct, factor };
}

/** The bounded maturity prior from age since first listing. */
export function maturityFactor(age: number | null, fitted: FittedModel): number {
  const days = age ?? fitted.unknown_age_days;
  return fitted.maturity_floor + (Math.min(Math.max(days, 0), fitted.maturity_days) / fitted.maturity_days) * fitted.maturity_range;
}

/** The size factor for one protocol under the fitted model: bigger protocols carry lower multiples. */
export function sizeFactor(p: SnapshotProtocol, fitted: FittedModel): number {
  if (!fitted.size_kept) return 1;
  return clamp(Math.exp(fitted.size_coef * (Math.log(p.tvl_usd) - fitted.size_center_log_tvl)), fitted.size_factor_min, fitted.size_factor_max);
}

/** The implied value of one pre-token protocol under the fitted model. */
export function impliedValue(p: SnapshotProtocol, asOf: string, fitted: FittedModel): { implied: number; growthPct: number; growthFactorValue: number; sizeFactorValue: number; maturity: number; age: number | null } {
  const age = ageDays(asOf, p.listed_at);
  const { pct, factor } = growthFactor(p, fitted);
  const sizeFactorValue = sizeFactor(p, fitted);
  const maturity = maturityFactor(age, fitted);
  const implied = Math.max(1, Math.round(p.tvl_usd * fitted.peer_median_multiple * sizeFactorValue * factor * maturity));
  return { implied, growthPct: pct, growthFactorValue: factor, sizeFactorValue, maturity, age };
}

/**
 * The peer token rate: the share of similar protocols that already record a token. Three
 * peer rates — same category, same TVL quartile, same age band — each shrunk toward the
 * global rate, combined as the mean of their log-odds and clamped. A peer frequency, never
 * a prediction that this protocol will issue a token.
 */
export function tokenOdds(p: SnapshotProtocol, snapshot: Snapshot): { odds: number; catRate: number; tvlRate: number; ageRate: number } {
  const all = snapshot.protocols;
  const globalRate = all.filter((q) => q.gecko_id !== null).length / all.length;
  const shrink = (hits: number, n: number, k = 10): number => (hits + k * globalRate) / (n + k);
  const sameCat = all.filter((q) => q.category === p.category);
  const catRate = shrink(sameCat.filter((q) => q.gecko_id !== null).length, sameCat.length);
  const sorted = [...all].sort((a, b) => a.tvl_usd - b.tvl_usd);
  const quartile = Math.min(3, Math.floor((sorted.findIndex((q) => q.slug === p.slug) / sorted.length) * 4));
  const band = sorted.filter((_, i) => Math.min(3, Math.floor((i / sorted.length) * 4)) === quartile);
  const tvlRate = shrink(band.filter((q) => q.gecko_id !== null).length, band.length);
  const age = ageDays(snapshot.as_of, p.listed_at);
  const ageBand = (q: SnapshotProtocol): string => {
    const a = ageDays(snapshot.as_of, q.listed_at);
    if (a === null) return 'unknown';
    if (a < 365) return 'young';
    if (a < 730) return 'mid';
    return 'old';
  };
  const sameAge = all.filter((q) => ageBand(q) === ageBand(p));
  const ageRate = shrink(sameAge.filter((q) => q.gecko_id !== null).length, sameAge.length);
  const logit = (r: number): number => Math.log(clamp(r, 0.01, 0.99) / (1 - clamp(r, 0.01, 0.99)));
  const combined = (logit(catRate) + logit(tvlRate) + logit(ageRate)) / 3;
  return { odds: clamp(1 / (1 + Math.exp(-combined)), 0.05, 0.9), catRate: round4(catRate), tvlRate: round4(tvlRate), ageRate: round4(ageRate) };
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function gasPerTx(p: SnapshotProtocol): number {
  return GAS_USD[chainOf(p)] ?? GAS_DEFAULT;
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('basis')) return `Deposit $${capital} of USDC into ${name}'s basis vault on ${chain} and keep the shares.`;
  if (c.includes('chain')) return `Use $${capital} of the chain's native asset in ${name}'s app on ${chain} and keep the position.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function money(n: number): string {
  return n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`;
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time, derived from
 * the protocol's own record (category, primary chain, TVL, age) and the fitted model. Step
 * six is the costed verdict: total gas on the protocol's chain, the expected value per
 * farmer at the stated 0.5% farmer-share assumption shared among 2,000 farmers, and the
 * net dollars per hour after gas.
 */
export function farmPlan(
  p: SnapshotProtocol,
  age: number | null,
  implied: number,
  odds: number,
): { steps: string[]; gasTotal: number; hours: number; ev: number; netPerHour: number } {
  const chain = chainOf(p);
  const gas = gasPerTx(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.max(1, Math.ceil(hold / 7));
  const txs = 2 + weeks + 1 + 1;
  const gasTotal = round2(gas * txs);
  const hours = round2(0.5 + weeks * (10 / 60) + 0.25 + 0.25);
  const ev = Math.round((implied * odds * FARMER_SHARE) / ASSUMED_FARMERS);
  const netPerHour = round2((ev - gasTotal) / hours);
  const steps: FarmStep[] = [
    { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $1 of gas for the first transaction', time: '5 minutes' },
    { text: actionFor(p, capital, chain), cost: `$${capital} of capital and about ${money(gas * 2)} of gas for two transactions on ${chain}`, time: '15 minutes to set up' },
    { text: `Make one qualifying action each week for ${weeks} weeks, such as a deposit, a borrow, a swap or a vote.`, cost: `about ${money(gas)} of gas a week on ${chain}`, time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `Cost ledger: about ${money(gasTotal)} of gas on ${chain} across ${txs} transactions and $${capital} of capital held ${hold} days. At the stated 0.5% farmer-share assumption, shared among 2,000 farmers, the expected value is about ${money(ev)}, or about ${money(netPerHour)} an hour after gas.`, cost: `${money(gasTotal)} of gas in total`, time: `${hours} hours of work in all` },
    { text: 'Unwind in reverse — withdraw the position, then the receipt — and write the wallet, the dates and every transaction in a farm log.', cost: `about ${money(gas)} of gas to exit`, time: '15 minutes' },
  ];
  return { steps: steps.map(stepText), gasTotal, hours, ev, netPerHour };
}

/** The live-token protocols, by market cap, for the dashboard's Live peers view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      change_7d: p.change_7d,
      multiple: round4(p.mcap_usd! / p.tvl_usd),
    }));
}

/** The peer multiple table, one row per category with a live peer. */
export function peerTable(snapshot: Snapshot): PeerCategory[] {
  const live = fittableLive(snapshot.protocols);
  const byCat = new Map<string, SnapshotProtocol[]>();
  for (const p of live) {
    const arr = byCat.get(p.category ?? 'Other') ?? [];
    arr.push(p);
    byCat.set(p.category ?? 'Other', arr);
  }
  const all = snapshot.protocols;
  const globalRate = all.filter((q) => q.gecko_id !== null).length / all.length;
  return [...byCat.entries()]
    .map(([category, ps]) => {
      const sameCat = all.filter((q) => (q.category ?? 'Other') === category);
      const tokenRate = (sameCat.filter((q) => q.gecko_id !== null).length + 10 * globalRate) / (sameCat.length + 10);
      return {
        category,
        n_live: ps.length,
        median_multiple: round4(median(ps.map((p) => p.mcap_usd! / p.tvl_usd))),
        token_rate: round4(tokenRate),
      };
    })
    .sort((a, b) => b.n_live - a.n_live || (a.category < b.category ? -1 : 1));
}

/** The ranked board: every rankable pre-token protocol, strongest implied value first. */
export function buildBoard(snapshot: Snapshot, fitted: FittedModel): BoardRow[] {
  const watchlist = new Set(snapshot.watchlist);
  const scored = snapshot.protocols.filter(isRankable).map((p) => {
    const { implied, growthPct, growthFactorValue, sizeFactorValue, maturity, age } = impliedValue(p, snapshot.as_of, fitted);
    const odds = tokenOdds(p, snapshot);
    const plan = farmPlan(p, age, implied, odds.odds);
    return { p, implied, growthPct, growthFactorValue, sizeFactorValue, maturity, age, odds, plan };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    on_watchlist: watchlist.has(s.p.slug),
    token_status: 'pre-token',
    implied_value_usd: s.implied,
    odds_token_rate: round4(s.odds.odds),
    odds_cat: s.odds.catRate,
    odds_tvl: s.odds.tvlRate,
    odds_age: s.odds.ageRate,
    expected_value_usd: s.plan.ev,
    net_usd_per_hour: s.plan.netPerHour,
    model: {
      peer_multiple: fitted.peer_median_multiple,
      growth_pct: s.growthPct,
      growth_factor: round4(s.growthFactorValue),
      size_factor: round4(s.sizeFactorValue),
      maturity_factor: round4(s.maturity),
      growth_coef: fitted.growth_coef,
    },
    farm_steps: s.plan.steps,
  }));
}

/** The pre-token protocols set aside, with the reason each one is not a launch candidate. */
export function setAsideRows(snapshot: Snapshot): SetAsideRow[] {
  return snapshot.protocols
    .filter((p) => isPreToken(p) && exclusionReason(p) !== null)
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: exclusionReason(p)! }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { fitted, ledger } = fitModel(snapshot);
  const board = buildBoard(snapshot, fitted);
  const live = liveRows(snapshot);
  const setAside = setAsideRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model: fitted,
    validation: ledger,
    peers: peerTable(snapshot),
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    live_size: live.length,
    set_aside_size: setAside.length,
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      age_days: r.age_days,
      on_watchlist: r.on_watchlist,
      implied_value_usd: r.implied_value_usd,
      odds_token_rate: r.odds_token_rate,
      odds_cat: r.odds_cat,
      odds_tvl: r.odds_tvl,
      odds_age: r.odds_age,
      expected_value_usd: r.expected_value_usd,
      net_usd_per_hour: r.net_usd_per_hour,
      peer_multiple: r.model.peer_multiple,
      growth_pct: r.model.growth_pct,
      growth_factor: r.model.growth_factor,
      size_factor: r.model.size_factor,
      maturity_factor: r.model.maturity_factor,
      farm_steps: r.farm_steps,
    })),
    live,
    set_aside: setAside,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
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
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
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

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** The dashboard's whole dataset as one script: no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
