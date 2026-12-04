// The LLM chooses one of the pre-computed options and explains why.
// Structured output (JSON schema) + timeout + deterministic fallback.
const fs = require("fs");
const path = require("path");
const Anthropic = require("@anthropic-ai/sdk");
const { zodOutputFormat } = require("@anthropic-ai/sdk/helpers/zod");
const { z } = require("zod");
const { ROOT } = require("./config");
const { fallbackChoice, liquidationRiskDetail } = require("./options");

const SYSTEM = fs.readFileSync(path.join(ROOT, "prompts", "agent_system.md"), "utf8");
const MODEL = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";
const TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS || (MODEL.includes("opus") ? 45000 : 20000));

const Decision = z.object({
  option_id: z.string().describe("Exactly one option_id from the provided list"),
  reason: z.string().describe("One or two short sentences explaining the choice"),
});

let client = null;
function getClient() {
  if (!client && process.env.ANTHROPIC_API_KEY) client = new Anthropic({ maxRetries: 1 });
  return client;
}

function buildPrompt(s, options, ctx) {
  const recent = (ctx.priceHistory || []).slice(-10).map((p) => p.price);
  // Figures the model may quote are computed here, so it never has to do its own arithmetic.
  const { recentDrop, pLiq } = liquidationRiskDetail(s, ctx.priceHistory || []);
  return JSON.stringify(
    {
      position: {
        health_factor: Number(s.hf.toFixed(4)),
        collateral_weth: s.collateral,
        debt_usdc: Number(s.debt.toFixed(2)),
        oracle_price_usd: s.price,
        price_source: s.priceMode,
        recent_prices_oldest_first: recent,
        price_drop_from_recent_peak_pct: Number((recentDrop * 100).toFixed(1)),
        liquidation_risk_pct: Math.round(pLiq * 100),
        pool_depth: { weth: Number(s.pool.weth.toFixed(2)), usdc: Number(s.pool.usdc.toFixed(0)) },
      },
      rescue_budget_usdc: Number(s.budget.toFixed(2)),
      daily_allowance_left_usdc: Number(s.dailyAllowance.toFixed(2)),
      thresholds: { act_below: 1.15, emergency_below: 1.05, deleverage_now_below: 1.02, target: 1.4 },
      options,
    },
    null,
    2
  );
}

async function decide(s, options, ctx = {}) {
  const fb = fallbackChoice(s, options);
  const c = getClient();
  if (!c) return { choice: fb, reason: "Fallback rule (no API key).", by: "fallback" };

  const t0 = Date.now();
  try {
    const res = await c.messages.parse(
      {
        model: MODEL,
        max_tokens: 4000,
        system: SYSTEM,
        messages: [{ role: "user", content: buildPrompt(s, options, ctx) }],
        output_config: { format: zodOutputFormat(Decision) },
      },
      { timeout: TIMEOUT_MS }
    );
    const out = res.parsed_output;
    const choice = out && options.find((o) => o.option_id === out.option_id);
    if (!choice) {
      return { choice: fb, reason: `Fallback rule (model returned an unknown option: ${out && out.option_id}).`, by: "fallback" };
    }
    return { choice, reason: out.reason, by: MODEL, ms: Date.now() - t0, usage: res.usage };
  } catch (e) {
    return { choice: fb, reason: `Fallback rule (LLM error: ${e.name || "error"}).`, by: "fallback", error: String(e.message || e).slice(0, 200) };
  }
}

module.exports = { decide, MODEL };
