// Agent decision logic — local only (no keys, no testnet, no LLM call).
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { deployUniswapV2 } = require("../scripts/lib/uniswap-v2");
const { computeOptions, allowedOptions, fallbackChoice, liquidationRisk, poolOut, hfOf } = require("../agent/options");

// A position like the demo: 1 WETH collateral, 792 USDC debt.
function state(over = {}) {
  const price = over.price ?? 1000;
  const debt = over.debt ?? 792;
  const s = {
    collateral: 1,
    debt,
    price,
    budget: 250,
    dailyAllowance: 160,
    pool: { weth: 60, usdc: 60 * price },
    ...over,
  };
  s.hf = over.hf ?? hfOf(s.collateral, s.debt, s.price);
  // same formula as PolicyVault.repayNeededForTarget()
  s.repayNeeded = over.repayNeeded ?? Math.max(0, s.debt - (s.collateral * s.price * 0.8) / 1.4);
  return s;
}
const ids = (opts) => opts.map((o) => o.option_id);
const opt = (opts, prefix) => opts.find((o) => o.option_id.startsWith(prefix));

describe("Agent decision logic", function () {
  describe("options", function () {
    it("always offers 'do nothing' with its risk score and risk-weighted penalty", function () {
      const { options } = computeOptions(state({ debt: 700 }), { priceHistory: [] });
      expect(ids(options)).to.include("do_nothing");
      expect(opt(options, "do_nothing").risk_weighted_penalty_usd).to.be.a("number");
      expect(opt(options, "do_nothing").risk_score).to.be.within(2, 95);
    });

    it("never offers a collateral sale above HF 1.05 (the vault would refuse it)", function () {
      const { options } = computeOptions(state({ debt: 715 }), {}); // HF ~1.12
      expect(options.some((o) => o.action === "deleverage")).to.equal(false);
    });

    it("repay is capped by the daily allowance outside emergency, not in emergency", function () {
      const normal = computeOptions(state({ debt: 715, dailyAllowance: 50 }), {}).options; // HF 1.12
      expect(opt(normal, "repay").amount_usdc).to.equal(50);
      const emerg = computeOptions(state({ debt: 770, dailyAllowance: 50 }), {}).options; // HF 1.039
      expect(opt(emerg, "repay").amount_usdc).to.be.greaterThan(50);
    });

    it("repay brings HF back to the 1.40 target when the budget allows", function () {
      const { options } = computeOptions(state({ debt: 715, dailyAllowance: 1000 }), {});
      expect(opt(options, "repay").hf_after).to.be.closeTo(1.4, 0.002);
    });

    it("a sale reaches the target and its cost stays under the vault limit (7%)", function () {
      const { options } = computeOptions(state({ debt: 792, budget: 0 }), {}); // HF 1.01
      const d = opt(options, "deleverage");
      expect(d.option_id).to.equal("deleverage_140");
      expect(d.cost_pct_of_sale).to.be.lessThan(7);
    });

    it("lowers its target when the pool is too shallow (1.40 → 1.20 → 1.10 → 1.05)", function () {
      const target = (depth) => {
        const s = state({ debt: 792, budget: 0 });
        s.pool = { weth: depth, usdc: depth * s.price };
        return opt(computeOptions(s, {}).options, "deleverage").option_id;
      };
      expect(target(60)).to.equal("deleverage_140");
      expect(target(8)).to.equal("deleverage_120");
      expect(target(6)).to.equal("deleverage_110");
      expect(target(4)).to.equal("deleverage_105");
    });

    it("treats a position already below HF 1.0 as certain liquidation", function () {
      expect(liquidationRisk(state({ debt: 820 }), [])).to.equal(1);
    });
  });

  describe("policy: the code decides what the model may choose", function () {
    it("budget empty, 1.02 ≤ HF < 1.05: ask the owner first — no sale yet", function () {
      const s = state({ debt: 770, budget: 0 }); // HF 1.039
      const allowed = allowedOptions(s, computeOptions(s, {}).options, {});
      expect(ids(allowed)).to.have.members(["do_nothing", "ask_owner"]);
    });

    it("after the owner's wait expires, a sale is allowed and asking again is not", function () {
      const s = state({ debt: 770, budget: 0 });
      const allowed = allowedOptions(s, computeOptions(s, {}).options, { askExpired: true });
      expect(allowed.some((o) => o.action === "deleverage")).to.equal(true);
      expect(ids(allowed)).to.not.include("ask_owner");
    });

    it("below HF 1.02 the wait is skipped: sale allowed, no asking", function () {
      const s = state({ debt: 792, budget: 0 }); // HF 1.01
      const allowed = allowedOptions(s, computeOptions(s, {}).options, {});
      expect(allowed.some((o) => o.action === "deleverage")).to.equal(true);
      expect(ids(allowed)).to.not.include("ask_owner");
    });
  });

  describe("deterministic fallback (model down, invalid answer, or critical HF)", function () {
    it("does nothing while HF ≥ 1.15", function () {
      const s = state({ debt: 650 });
      expect(fallbackChoice(s, computeOptions(s, {}).options).option_id).to.equal("do_nothing");
    });

    it("repays from the budget when it can", function () {
      const s = state({ debt: 715 });
      expect(fallbackChoice(s, computeOptions(s, {}).options).action).to.equal("repay");
    });

    it("sells collateral below HF 1.02 when the budget is empty", function () {
      const s = state({ debt: 792, budget: 0 });
      const allowed = allowedOptions(s, computeOptions(s, {}).options, {});
      expect(fallbackChoice(s, allowed).action).to.equal("deleverage");
    });

    it("asks the owner in the 1.02–1.05 band when the budget is empty", function () {
      const s = state({ debt: 770, budget: 0 });
      const allowed = allowedOptions(s, computeOptions(s, {}).options, {});
      expect(fallbackChoice(s, allowed).action).to.equal("ask_owner");
    });
  });

  describe("the agent's simulation matches the contracts", function () {
    it("poolOut() equals Uniswap V2 getAmountOut on the real pair", async function () {
      const [owner] = await ethers.getSigners();
      const Token = await ethers.getContractFactory("MockERC20");
      const usdc = await Token.deploy("USDC", "USDC", 6);
      const weth = await Token.deploy("WETH", "WETH", 18);
      const oracle = await (await ethers.getContractFactory("DemoOracle")).deploy(owner.address, 1000n * 10n ** 8n);
      const { pair } = await deployUniswapV2(owner, await weth.getAddress(), await usdc.getAddress());
      const pool = await (await ethers.getContractFactory("V2PoolKeeper")).deploy(pair, weth, usdc, oracle, owner.address);
      await usdc.setMinter(pool, true);
      await weth.setMinter(pool, true);
      await pool.setDepth(ethers.parseEther("6"));

      for (const w of [0.05, 0.29, 0.6]) {
        const onchain = Number(ethers.formatUnits(await pool.getAmountOut(ethers.parseEther(String(w)), true), 6));
        expect(poolOut(w, { weth: 6, usdc: 6000 })).to.be.closeTo(onchain, 0.01);
      }
    });
  });
});
