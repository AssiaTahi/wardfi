// Reset the demo: fresh protected + unprotected positions at the real ETH price,
// pool re-centred, deployments/<network>.json updated. Reuses tokens/oracle/lend/pool.
// Usage:
//   npx hardhat run scripts/reset-demo.js --network hedera
//   BUDGET_PCT=0 npx hardhat run scripts/reset-demo.js --network hedera   (no rescue budget → deleverage path)
//   POOL_DEPTH=6 …                                                         (shallow pool, in WETH)
const hre = require("hardhat");
const fs = require("fs");
const path = require("path");
const { ethers } = hre;

const E = (n) => ethers.parseEther(String(n));
const U = (n) => ethers.parseUnits(Number(n).toFixed(6), 6);

async function send(label, p) {
  const rc = await (await p).wait();
  console.log(`  ✓ ${label}`);
  return rc;
}

async function main() {
  const file = path.join(__dirname, "..", "deployments", `${hre.network.name}.json`);
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));
  const [owner, agent, , feeder] = await ethers.getSigners();
  const at = (name, addr, signer = owner) => ethers.getContractAt(name, addr, signer);

  const usdc = await at("MockERC20", dep.contracts.usdc);
  const weth = await at("MockERC20", dep.contracts.weth);
  const oracle = await at("DemoOracle", dep.contracts.oracle);
  const pool = await at("V2PoolKeeper", dep.contracts.poolKeeper); // keeper of the Uniswap V2 pair

  const budgetPct = Number(process.env.BUDGET_PCT ?? 30) / 100;
  const depth = Number(process.env.POOL_DEPTH ?? 60);

  const r = await fetch("https://api.coinbase.com/v2/prices/ETH-USD/spot");
  const price = Number((await r.json()).data.amount);
  console.log(`Real ETH price $${price} | budget ${budgetPct * 100}% of debt | pool depth ${depth} WETH`);

  await send("oracle → real price (PRIX RÉEL)", oracle.setPrice(BigInt(Math.round(price * 1e8)), 0, { gasLimit: 800_000 }));
  await send(`pool depth ${depth} WETH at oracle price`, pool.setDepth(E(depth)));

  const Vault = await ethers.getContractFactory("PolicyVault");
  const mk = async () => {
    const v = await Vault.deploy(owner.address, dep.contracts.lend, dep.contracts.pool); // pool = Uniswap V2 pair
    await v.waitForDeployment();
    return v;
  };
  const vault = await mk();
  const naked = await mk();
  console.log("  ✓ new vaults", await vault.getAddress(), await naked.getAddress());
  await send("agent set on protected vault", vault.setAgent(agent.address));

  const debt = (price * 0.8) / 1.5; // HF 1.5
  for (const [label, v] of [["protected", vault], ["unprotected", naked]]) {
    await send(`${label}: mint+approve+deposit 1 WETH`, weth.mint(owner.address, E(1)));
    await send(`${label}: approve`, weth.approve(await v.getAddress(), E(1)));
    await send(`${label}: deposit`, v.depositCollateral(E(1)));
    await send(`${label}: borrow ${debt.toFixed(2)}`, v.borrow(U(debt)));
  }
  if (budgetPct > 0) {
    const b = debt * budgetPct;
    await send(`budget ${b.toFixed(2)} tUSDC`, usdc.mint(owner.address, U(b)));
    await send("budget approve", usdc.approve(await vault.getAddress(), U(b)));
    await send("budget fund", vault.fundBudget(U(b)));
  }

  dep.previousVaults = [...(dep.previousVaults || []), { vault: dep.contracts.vault, unprotectedVault: dep.contracts.unprotectedVault }];
  dep.contracts.vault = await vault.getAddress();
  dep.contracts.unprotectedVault = await naked.getAddress();
  dep.resetAt = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(dep, null, 2));
  console.log(`\nProtected HF ${ethers.formatEther(await vault.healthFactor())} | budget ${ethers.formatUnits(await vault.budget(), 6)}`);
  console.log("deployments updated — restart agent and liquidator.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
