// Read the on-chain state of a position (all values as JS numbers for reasoning).
const { ethers } = require("./config");

const MAX = ethers.MaxUint256;

// Retry transient JSON-RPC relay errors (e.g. "missing revert data").
async function withRetry(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 1000 * i));
    }
  }
}

async function readState(c, vault) {
  return withRetry(() => readOnce(c, vault));
}

async function readOnce(c, vault) {
  const [hf, debt, coll, budget, allowance, needed, price, mode, updatedAt, rW, rU, paused] = await Promise.all([
    vault.healthFactor(),
    vault.debt(),
    vault.collateral(),
    vault.budget(),
    vault.dailyAllowance(),
    vault.repayNeededForTarget(),
    c.oracle.price(),
    c.oracle.mode(),
    c.oracle.updatedAt(),
    c.pool.reserveWeth(),
    c.pool.reserveUsdc(),
    vault.paused(),
  ]);
  return {
    vault: await vault.getAddress(),
    hf: hf === MAX ? Infinity : Number(ethers.formatEther(hf)),
    debt: Number(ethers.formatUnits(debt, 6)),
    collateral: Number(ethers.formatEther(coll)),
    budget: Number(ethers.formatUnits(budget, 6)),
    dailyAllowance: Number(ethers.formatUnits(allowance, 6)),
    repayNeeded: Number(ethers.formatUnits(needed, 6)),
    price: Number(price) / 1e8,
    priceMode: Number(mode) === 0 ? "PRIX RÉEL" : "SCÉNARIO SIMULÉ",
    priceUpdatedAt: Number(updatedAt),
    pool: { weth: Number(ethers.formatEther(rW)), usdc: Number(ethers.formatUnits(rU, 6)) },
    paused,
    raw: { debt, coll, budget, allowance, needed },
  };
}

module.exports = { readState, withRetry };
