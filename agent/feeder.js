// Oracle feeder. Two modes, always labelled on screen:
//   node agent/feeder.js live    → pushes the REAL ETH/USD price (Coinbase) every 30 s  ("PRIX RÉEL")
//   node agent/feeder.js crash   → replayable crash scenario                            ("SCÉNARIO SIMULÉ")
//   node agent/feeder.js set 1500 → one scripted price
// Each price update also re-centres the demo pool in the same tx (stands in for arbitrageurs).
const { wallet, contracts, ethers } = require("./config");

const feeder = wallet("ORACLE_FEEDER_PRIVATE_KEY");
const c = contracts(feeder);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function realPrice() {
  const r = await fetch("https://api.coinbase.com/v2/prices/ETH-USD/spot");
  return Number((await r.json()).data.amount);
}

async function push(price, mode) {
  const p8 = BigInt(Math.round(price * 1e8));
  await (await c.oracle.setPrice(p8, mode, { gasLimit: 800_000 })).wait(); // also re-centres the pool
  const label = mode === 0 ? "PRIX RÉEL" : "SCÉNARIO SIMULÉ";
  const [hfP, hfU] = await Promise.all([c.vault.healthFactor(), c.unprotectedVault.healthFactor()]);
  const f = (x) => (x === ethers.MaxUint256 ? "∞" : Number(ethers.formatEther(x)).toFixed(3));
  console.log(`[${new Date().toLocaleTimeString("fr-FR")}] ${label}: ETH $${price.toFixed(2)} | HF protected ${f(hfP)} | unprotected ${f(hfU)}`);
}

// Price at which the unprotected twin reaches a given HF.
async function priceForHf(hf) {
  const [coll, debt] = await Promise.all([c.unprotectedVault.collateral(), c.unprotectedVault.debt()]);
  return (hf * Number(ethers.formatUnits(debt, 6))) / (Number(ethers.formatEther(coll)) * 0.8);
}

async function crash() {
  // Smooth, replayable crash: every price step is computed ONCE, up front, from the
  // starting position (HF 1.30 → 0.95 for an untouched position, ≈ 3 min).
  // Recomputing after a liquidation would create an artificial −13% gap.
  const steps = [1.28, 1.2, 1.14, 1.1, 1.07, 1.04, 1.01, 0.98, 0.95];
  const prices = [];
  for (const hf of steps) prices.push(await priceForHf(hf));
  console.log("Crash path:", prices.map((p) => "$" + p.toFixed(0)).join(" → "));
  const stepMs = Number(process.env.CRASH_STEP_MS || 20000);
  for (const p of prices) {
    await push(p, 1);
    await sleep(stepMs);
  }
  console.log("Crash scenario finished.");
}

(async () => {
  const [mode, arg] = process.argv.slice(2);
  if (mode === "crash") return crash();
  if (mode === "set") return push(Number(arg), 1);
  // live
  let last = 0;
  for (;;) {
    try {
      const p = await realPrice();
      if (Math.abs(p - last) / (last || 1) > 0.0005) {
        await push(p, 0);
        last = p;
      }
    } catch (e) {
      console.log("feeder error:", e.shortMessage || e.message);
    }
    await sleep(30000);
  }
})();
