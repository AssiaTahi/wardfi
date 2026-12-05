const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { deployUniswapV2 } = require("../scripts/lib/uniswap-v2");

const E = (n) => ethers.parseEther(String(n)); // WETH, 18 dec
const U = (n) => ethers.parseUnits(String(n), 6); // USDC, 6 dec
const P = (n) => ethers.parseUnits(String(n), 8); // price, 8 dec
const hf = (x) => Number(ethers.formatEther(x));

async function deploy() {
  const [owner, agent, liquidator, attacker, feeder, owner2] = await ethers.getSigners();

  const Token = await ethers.getContractFactory("MockERC20");
  const usdc = await Token.deploy("Test USDC", "tUSDC", 6);
  const weth = await Token.deploy("Test WETH", "tWETH", 18);

  const oracle = await (await ethers.getContractFactory("DemoOracle")).deploy(feeder.address, P(3000));
  const lend = await (await ethers.getContractFactory("MiniLend")).deploy(weth, usdc, oracle);
  await usdc.mint(lend, U(1_000_000));

  // Real Uniswap V2 pair (Uniswap's published bytecode) + demo keeper that re-centres it
  const { pair } = await deployUniswapV2(owner, await weth.getAddress(), await usdc.getAddress());
  const pool = await (await ethers.getContractFactory("V2PoolKeeper")).deploy(pair, weth, usdc, oracle, feeder.address);
  await usdc.setMinter(pool, true);
  await weth.setMinter(pool, true);
  await pool.connect(feeder).setDepth(E(60)); // 60 WETH / 180k USDC: ~200x a $900 sale
  await pool.setKeeper(oracle); // the oracle re-centres the pool in the same tx as each price update
  await oracle.setSyncTarget(pool);

  const Vault = await ethers.getContractFactory("PolicyVault");

  // Protected position: 1 WETH collateral, 1600 USDC debt (HF 1.5 at $3000), 500 USDC budget
  const vault = await Vault.deploy(owner.address, lend, pair);
  await vault.setAgent(agent.address);
  await weth.mint(owner, E(1));
  await weth.approve(vault, E(1));
  await vault.depositCollateral(E(1));
  await vault.borrow(U(1600));
  await usdc.mint(owner, U(500));
  await usdc.approve(vault, U(500));
  await vault.fundBudget(U(500));

  // Unprotected twin position (no agent) for the duel
  const naked = await Vault.deploy(owner2.address, lend, pair);
  await weth.mint(owner2, E(1));
  await weth.connect(owner2).approve(naked, E(1));
  await naked.connect(owner2).depositCollateral(E(1));
  await naked.connect(owner2).borrow(U(1600));

  // Liquidator bot funds
  await usdc.mint(liquidator, U(10_000));
  await usdc.connect(liquidator).approve(lend, ethers.MaxUint256);

  const setPrice = (usd) => oracle.connect(feeder).setPrice(P(usd), 1); // pool synced in the same tx

  return { owner, agent, liquidator, attacker, feeder, owner2, usdc, weth, oracle, lend, pool, pair, vault, naked, setPrice };
}

describe("WardFi", function () {
  describe("setup", function () {
    it("opens a healthy position at HF 1.5", async function () {
      const { vault } = await loadFixture(deploy);
      expect(hf(await vault.healthFactor())).to.be.closeTo(1.5, 0.001);
      expect(await vault.budget()).to.equal(U(500));
    });
  });

  describe("rescueRepay", function () {
    it("repays from budget toward HF 1.4, capped at 20% of debt per day", async function () {
      const { vault, agent, setPrice } = await loadFixture(deploy);
      await setPrice(2240); // HF 1.12 (< 1.15 → act)
      const before = await vault.healthFactor();
      expect(hf(before)).to.be.closeTo(1.12, 0.001);

      await vault.connect(agent).rescueRepay(U(10_000)); // asks too much → trimmed
      const after = await vault.healthFactor();
      expect(after).to.be.gt(before);
      // daily cap = 20% of 1600 = 320 USDC
      expect(await vault.budget()).to.equal(U(500 - 320));
      expect(await vault.dailyAllowance()).to.equal(0);
    });

    it("does not repay more than needed to reach the target", async function () {
      const { vault, agent, setPrice } = await loadFixture(deploy);
      await setPrice(2700); // HF 1.35
      const needed = await vault.repayNeededForTarget();
      await vault.connect(agent).rescueRepay(U(10_000));
      expect(await vault.budget()).to.equal(U(500) - needed);
      expect(hf(await vault.healthFactor())).to.be.closeTo(1.4, 0.001);
    });

    it("lifts the daily cap in emergency (HF < 1.05), within the budget", async function () {
      const { vault, agent, setPrice } = await loadFixture(deploy);
      await setPrice(2080); // HF 1.04
      const needed = await vault.repayNeededForTarget(); // ≈ 411 USDC > daily cap of 320
      expect(needed).to.be.gt(U(320));
      await vault.connect(agent).rescueRepay(U(10_000));
      expect(await vault.budget()).to.equal(U(500) - needed);
      expect(hf(await vault.healthFactor())).to.be.closeTo(1.4, 0.001);
    });
  });

  describe("rescueDeleverage", function () {
    it("is refused outside emergency (HF >= 1.05)", async function () {
      const { vault, agent, setPrice } = await loadFixture(deploy);
      await setPrice(2240); // HF 1.12
      await expect(vault.connect(agent).rescueDeleverage(E(0.1))).to.be.revertedWith("not emergency");
    });

    it("sells collateral in the fixed pool and brings HF back near 1.4", async function () {
      const { vault, agent, owner, setPrice } = await loadFixture(deploy);
      await vault.withdrawBudget(U(500)); // budget exhausted scenario
      await setPrice(2030); // HF ~1.015 (< 1.02 → deleverage now)
      await expect(vault.connect(agent).rescueDeleverage(E(0.47))).to.emit(vault, "RescueDeleverage");
      expect(hf(await vault.healthFactor())).to.be.within(1.3, 1.42);
    });

    it("the sale is a real Uniswap V2 swap on the fixed pair", async function () {
      const { vault, agent, pair, setPrice } = await loadFixture(deploy);
      await vault.withdrawBudget(U(500));
      await setPrice(2030);
      await expect(vault.connect(agent).rescueDeleverage(E(0.47))).to.emit(pair, "Swap");
    });

    it("refuses to oversell past the target", async function () {
      const { vault, agent, setPrice } = await loadFixture(deploy);
      await setPrice(2030);
      await expect(vault.connect(agent).rescueDeleverage(E(0.8))).to.be.revertedWith("oversell");
    });

    it("refuses a sale worse than oracle − (penalty − 1%) — retry smaller works", async function () {
      const { vault, agent, pool, feeder, setPrice } = await loadFixture(deploy);
      await setPrice(2030);
      await pool.setDepth(E(3)); // shallow pool (owner)
      await expect(vault.connect(agent).rescueDeleverage(E(0.47))).to.be.revertedWith("slippage");
      await vault.connect(agent).rescueDeleverage(E(0.1)); // smaller sale, lower target
      expect(hf(await vault.healthFactor())).to.be.gt(1.02);
    });
  });

  describe("oracle and pool move together", function () {
    it("a price update re-centres the pool in the same transaction", async function () {
      const { pool, setPrice } = await loadFixture(deploy);
      await setPrice(2030);
      const poolPrice = Number(ethers.formatUnits(await pool.reserveUsdc(), 6)) / Number(ethers.formatEther(await pool.reserveWeth()));
      expect(poolPrice).to.be.closeTo(2030, 0.01);
    });
  });

  describe("stale agent view: the contract re-checks at execution", function () {
    it("repay is refused if the price recovered since the agent read it", async function () {
      const { vault, agent, setPrice } = await loadFixture(deploy);
      await setPrice(2240); // agent reads HF 1.12 and decides to repay…
      await setPrice(3000); // …but the price recovers before the tx lands (HF 1.5)
      await expect(vault.connect(agent).rescueRepay(U(320))).to.be.revertedWith("already at target");
      expect(await vault.budget()).to.equal(U(500));
    });

    it("repay amount is recomputed on-chain from the current oracle price", async function () {
      const { vault, agent, setPrice } = await loadFixture(deploy);
      await setPrice(2240); // agent computes the need at HF 1.12 (~320 USDC)…
      await setPrice(2700); // …price partly recovers (HF 1.35): need is now ~57 USDC
      const neededNow = await vault.repayNeededForTarget();
      await vault.connect(agent).rescueRepay(U(320));
      expect(await vault.budget()).to.equal(U(500) - neededNow);
      expect(hf(await vault.healthFactor())).to.be.closeTo(1.4, 0.001);
    });

    it("deleverage is refused if the pool price is stale and too low vs the oracle", async function () {
      const { vault, agent, oracle, feeder, setPrice } = await loadFixture(deploy);
      await setPrice(1900); // pool centred at $1900
      await oracle.setSyncTarget(ethers.ZeroAddress); // simulate a pool that lags the oracle
      await oracle.connect(feeder).setPrice(P(2030), 1); // oracle moves up, pool stays at $1900 (-6.4%)
      // HF ~1.015 < 1.05: deleverage allowed, but the pool pays < oracle − 7% after fee+slippage
      await expect(vault.connect(agent).rescueDeleverage(E(0.47))).to.be.revertedWith("slippage");
    });
  });

  describe("security: stolen agent key", function () {
    it("cannot withdraw budget, collateral, borrow, or change settings", async function () {
      const { vault, agent } = await loadFixture(deploy);
      await expect(vault.connect(agent).withdrawBudget(1)).to.be.revertedWith("not owner");
      await expect(vault.connect(agent).withdrawCollateral(1)).to.be.revertedWith("not owner");
      await expect(vault.connect(agent).borrow(1)).to.be.revertedWith("not owner");
      await expect(vault.connect(agent).setAgent(agent.address)).to.be.revertedWith("not owner");
      await expect(vault.connect(agent).setPaused(false)).to.be.revertedWith("not owner");
    });

    it("cannot force a loss-making sale while the position is safe", async function () {
      const { vault, agent } = await loadFixture(deploy);
      await expect(vault.connect(agent).rescueDeleverage(E(0.5))).to.be.revertedWith("not emergency");
    });

    it("cannot call the swap callback directly", async function () {
      const { vault, attacker } = await loadFixture(deploy);
      await expect(vault.connect(attacker).onCollateralWithdrawn(E(1), "0x")).to.be.revertedWith("unauthorized");
    });

    it("a stranger cannot act at all", async function () {
      const { vault, attacker, setPrice } = await loadFixture(deploy);
      await setPrice(2240);
      await expect(vault.connect(attacker).rescueRepay(U(100))).to.be.revertedWith("not agent");
    });

    it("owner pause stops the agent", async function () {
      const { vault, agent, setPrice } = await loadFixture(deploy);
      await vault.setPaused(true);
      await setPrice(2240);
      await expect(vault.connect(agent).rescueRepay(U(100))).to.be.revertedWith("paused");
    });
  });

  describe("duel: liquidator vs guardian", function () {
    it("liquidates the unprotected position; the protected one stays out of reach", async function () {
      const { vault, naked, agent, liquidator, lend, setPrice } = await loadFixture(deploy);
      await setPrice(2240); // guardian acts at HF 1.12
      await vault.connect(agent).rescueRepay(U(10_000));
      await setPrice(1950); // crash: naked HF 0.975

      await expect(lend.connect(liquidator).liquidate(naked, U(800))).to.emit(lend, "Liquidated");
      expect(hf(await vault.healthFactor())).to.be.gt(1.0);
      await expect(lend.connect(liquidator).liquidate(vault, U(800))).to.be.revertedWith("position healthy");
    });
  });
});
