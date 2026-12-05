// Compute and simulate the candidate rescue options. Deterministic code only:
// the LLM later chooses among these, it never invents amounts.
const { T, LIQ } = require("./config");

const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;

function hfOf(collateral, debt, price) {
  return debt <= 0 ? Infinity : (collateral * price * LIQ.LT) / debt;
}

// Same formula as Uniswap V2 getAmountOut (x·y=k, 0.3% fee), used by PolicyVault on the pair
function poolOut(wethIn, pool) {
  const inWithFee = wethIn * (1 - LIQ.POOL_FEE);
  return (inWithFee * pool.usdc) / (pool.weth + inWithFee);
}

// Collateral to sell so HF reaches `target`.
// HF rises with the amount sold only up to a point: in a shallow pool, selling more
// eventually gets so little USDC that HF falls again. So scan for the first amount that
// reaches the target (on the rising part), then refine by binary search.
function wethToSellFor(target, s) {
  const after = (w) => hfOf(s.collateral - w, s.debt - poolOut(w, s.pool), s.price);
  const max = s.collateral * 0.95;
  const STEPS = 400;
  let lo = 0;
  let hi = null;
  for (let i = 1; i <= STEPS; i++) {
    const w = (max * i) / STEPS;
    if (after(w) >= target) { hi = w; break; }
    lo = w;
  }
  if (hi == null) return null;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (after(mid) < target) lo = mid;
    else hi = mid;
  }
  return hi;
}

// Probability-of-liquidation heuristic for "do nothing":
// price drop needed to reach HF 1.0 vs. the largest recent drop.
// A risk SCORE (0–1), not a statistical probability: how fast the price is falling
// compared with the margin left before HF 1.0. Capped at 0.95 so it never claims certainty above HF 1.0.
function liquidationRiskDetail(s, priceHistory) {
  const recent = priceHistory.filter((p) => p.t >= Date.now() / 1000 - 600).map((p) => p.price);
  const peak = recent.length ? Math.max(...recent) : s.price;
  const recentDrop = Math.max(0, (peak - s.price) / peak);
  if (s.hf < 1) return { recentDrop, pLiq: 1 };
  const dropToLiq = 1 - 1 / s.hf; // e.g. HF 1.10 → price must fall 9.1%
  const p = recentDrop / Math.max(dropToLiq, 1e-6);
  return { recentDrop, pLiq: Math.min(0.95, Math.max(0.02, p)) };
}
function liquidationRisk(s, priceHistory) {
  return liquidationRiskDetail(s, priceHistory).pLiq;
}

function computeOptions(s, ctx) {
  const options = [];
  const emergency = s.hf < T.EMERGENCY;
  const liqLossUsd = LIQ.PENALTY * LIQ.CLOSE_FACTOR * s.debt * (1 + LIQ.PENALTY); // penalty on seized collateral
  const pLiq = liquidationRisk(s, ctx.priceHistory || []);

  options.push({
    option_id: "do_nothing",
    action: "none",
    hf_after: r3(s.hf),
    cost_usd: 0,
    risk_score: Math.round(pLiq * 100),
    risk_weighted_penalty_usd: r2(pLiq * liqLossUsd),
    note: `Risk score ${(pLiq * 100).toFixed(0)}/100 (heuristic, not a probability) → risk-weighted penalty ${r2(pLiq * liqLossUsd)} USD (penalty if liquidated: ${r2(liqLossUsd)} USD).`,
  });

  // Repay from budget (contract trims to need, budget and — outside emergency — the daily cap)
  let repay = Math.min(s.repayNeeded, s.budget);
  if (!emergency) repay = Math.min(repay, s.dailyAllowance);
  if (repay > 0.01) {
    options.push({
      option_id: "repay",
      action: "repay",
      amount_usdc: r2(repay),
      hf_after: r3(hfOf(s.collateral, s.debt - repay, s.price)),
      cost_usd: 0,
      note: `Uses ${r2(repay)} of ${r2(s.budget)} USDC rescue budget (capital set aside, not a loss)` +
        (emergency ? "; emergency: daily cap lifted." : `; daily allowance left ${r2(s.dailyAllowance)} USDC.`),
    });
  }

  // Deleverage (contract allows only below HF 1.05)
  if (emergency) {
    for (const target of T.FALLBACK_TARGETS) {
      const w = wethToSellFor(target, s);
      if (w == null || w <= 0) continue;
      const out = poolOut(w, s.pool);
      const slippage = Math.max(0, 1 - out / (w * s.price)); // vs oracle price
      if (slippage > LIQ.MAX_SLIPPAGE - 0.005) continue; // contract would refuse
      options.push({
        option_id: `deleverage_${Math.round(target * 100)}`,
        action: "deleverage",
        amount_weth: w,
        target_hf: target,
        hf_after: r3(target),
        cost_usd: r2(w * s.price * slippage),
        cost_pct_of_sale: r2(slippage * 100),
        note: `Sell ${w.toFixed(4)} WETH (~${r2(w * s.price)} USD at oracle price) in the pool for ~${r2(out)} USDC; fee+slippage ${(slippage * 100).toFixed(2)}% = ${r2(w * s.price * slippage)} USD; repay debt.`,
      });
      break; // highest reachable target only
    }
  }

  // Ask owner: budget exhausted, 1.02 <= HF < 1.05
  if (emergency && s.budget < 0.01 && s.hf >= T.CRITICAL) {
    options.push({
      option_id: "ask_owner",
      action: "ask_owner",
      hf_after: r3(s.hf),
      cost_usd: 0,
      note: "Budget exhausted. Ask the owner to top up; wait up to 10 min (monitoring continues, deleverage at once if HF < 1.02).",
    });
  }

  return { options, pLiq, emergency };
}

// Policy (code, not the model, decides which options are allowed — SPEC §3):
// budget exhausted and 1.02 ≤ HF < 1.05 → ask the owner first, no sale yet;
// HF < 1.02 or the owner's wait expired → sale allowed, asking again is not.
function allowedOptions(s, options, mem = {}) {
  const budgetOut = s.budget < 0.01;
  const emergency = s.hf < T.EMERGENCY;
  let opts = options;
  if (emergency && budgetOut && s.hf >= T.CRITICAL && !mem.askExpired) opts = opts.filter((o) => o.action !== "deleverage");
  if (s.hf < T.CRITICAL || mem.askExpired) opts = opts.filter((o) => o.action !== "ask_owner");
  return opts;
}

// Deterministic fallback when the LLM is unavailable or answers out of bounds.
function fallbackChoice(s, options) {
  const by = (pfx) => options.find((o) => o.option_id.startsWith(pfx));
  if (s.hf >= T.ACT) return by("do_nothing");
  if (by("repay")) return by("repay");
  if (s.hf < T.CRITICAL && by("deleverage")) return by("deleverage");
  if (by("ask_owner")) return by("ask_owner");
  if (by("deleverage")) return by("deleverage");
  return by("do_nothing");
}

module.exports = { computeOptions, allowedOptions, fallbackChoice, liquidationRisk, liquidationRiskDetail, hfOf, poolOut, wethToSellFor };
