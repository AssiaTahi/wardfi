// Deploy the full WardFi demo on Hedera testnet.
// Usage: npx hardhat run scripts/deploy.js --network hedera
// Writes addresses to deployments/<network>.json
const hre = require("hardhat");
const fs = require("fs");
const path = require("path");
const { ethers } = hre;
const { deployUniswapV2 } = require("./lib/uniswap-v2");

const E = (n) => ethers.parseEther(String(n));
const U = (n) => ethers.parseUnits(Number(n).toFixed(6), 6);

async function realEthPrice() {
  const res = await fetch("https://api.coinbase.com/v2/prices/ETH-USD/spot");
  const j = await res.json();
  return Number(j.data.amount);
}

async function send(label, txPromise) {
  const tx = await txPromise;
  const rc = await tx.wait();
  console.log(`  ✓ ${label}  ${rc.hash}`);
  return rc;
}

async function deployC(name, ...args) {
  const c = await (await ethers.getContractFactory(name)).deploy(...args);
  await c.waitForDeployment();
  console.log(`  ✓ ${name} at ${await c.getAddress()}`);
  return c;
}

async function main() {
  const [owner, agent, liquidator, feeder] = await ethers.getSigners();
  if (!feeder) throw new Error("Need OWNER, AGENT, LIQUIDATOR, ORACLE_FEEDER keys in .env");
  console.log("Network:", hre.network.name);
  console.log("Owner     ", owner.address);
  console.log("Agent     ", agent.address);
  console.log("Liquidator", liquidator.address);
  console.log("Feeder    ", feeder.address);

  // 1. Gas money (HBAR) for the role accounts
  console.log("\nFunding role accounts with HBAR…");
  for (const [label, s] of [["agent", agent], ["liquidator", liquidator], ["feeder", feeder]]) {
    const bal = await ethers.provider.getBalance(s.address);
    if (bal < E(20)) await send(`50 HBAR → ${label}`, owner.sendTransaction({ to: s.address, value: E(50), gasLimit: 1_000_000 }));
  }

  const price = await realEthPrice();
  const price8 = BigInt(Math.round(price * 1e8));
  console.log(`\nReal ETH price: $${price}`);

  // 2. Contracts
  console.log("\nDeploying contracts…");
  const usdc = await deployC("MockERC20", "Test USDC", "tUSDC", 6);
  const weth = await deployC("MockERC20", "Test WETH", "tWETH", 18);
  const oracle = await deployC("DemoOracle", feeder.address, price8);
  const lend = await deployC("MiniLend", await weth.getAddress(), await usdc.getAddress(), await oracle.getAddress());
  const { factory, pair } = await deployUniswapV2(owner, await weth.getAddress(), await usdc.getAddress(), { gasLimit: 6_000_000 });
  console.log(`  ✓ UniswapV2Factory at ${await factory.getAddress()}
  ✓ UniswapV2Pair tWETH/tUSDC at ${await pair.getAddress()}`);
  const pool = await deployC(
    "V2PoolKeeper", await pair.getAddress(), await weth.getAddress(), await usdc.getAddress(), await oracle.getAddress(), feeder.address
  );
  const vault = await deployC("PolicyVault", owner.address, await lend.getAddress(), await pair.getAddress());
  const naked = await deployC("PolicyVault", owner.address, await lend.getAddress(), await pair.getAddress());

  // 3. Wiring and liquidity
  console.log("\nSetting up…");
  await send("pool keeper may mint tUSDC", usdc.setMinter(await pool.getAddress(), true));
  await send("pool keeper may mint tWETH", weth.setMinter(await pool.getAddress(), true));
  await send("seed Uniswap V2 pair: 60 WETH at oracle price", pool.setDepth(E(60)));
  await send("pool keeper = oracle", pool.setKeeper(await oracle.getAddress()));
  await send("oracle syncs pool on every update", oracle.setSyncTarget(await pool.getAddress()));
  await send("lend liquidity 1M tUSDC", usdc.mint(await lend.getAddress(), U(1_000_000)));
  await send("vault agent set", vault.setAgent(agent.address));

  // 4. Two identical positions: 1 WETH collateral, borrow to HF 1.5
  const debt = (price * 0.8) / 1.5;
  const budgetAmt = debt * 0.3;
  for (const [label, v] of [["protected", vault], ["unprotected", naked]]) {
    await send(`${label}: mint 1 WETH`, weth.mint(owner.address, E(1)));
    await send(`${label}: approve`, weth.approve(await v.getAddress(), E(1)));
    await send(`${label}: deposit`, v.depositCollateral(E(1)));
    await send(`${label}: borrow ${debt.toFixed(2)} tUSDC`, v.borrow(U(debt)));
  }
  await send(`budget mint ${budgetAmt.toFixed(2)}`, usdc.mint(owner.address, U(budgetAmt)));
  await send("budget approve", usdc.approve(await vault.getAddress(), U(budgetAmt)));
  await send("budget fund", vault.fundBudget(U(budgetAmt)));

  // 5. Liquidator bot capital
  await send("liquidator capital 10k tUSDC", usdc.mint(liquidator.address, U(10_000)));
  await send(
    "liquidator approve",
    usdc.connect(liquidator).approve(await lend.getAddress(), ethers.MaxUint256)
  );

  const prev = fs.existsSync(path.join(__dirname, "..", "deployments", `${hre.network.name}.json`))
    ? JSON.parse(fs.readFileSync(path.join(__dirname, "..", "deployments", `${hre.network.name}.json`), "utf8"))
    : {};
  const out = {
    hcsTopicId: prev.hcsTopicId,
    network: hre.network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    deployedAt: new Date().toISOString(),
    accounts: { owner: owner.address, agent: agent.address, liquidator: liquidator.address, feeder: feeder.address },
    contracts: {
      usdc: await usdc.getAddress(),
      weth: await weth.getAddress(),
      oracle: await oracle.getAddress(),
      lend: await lend.getAddress(),
      pool: await pair.getAddress(), // Uniswap V2 pair
      poolKeeper: await pool.getAddress(),
      uniswapV2Factory: await factory.getAddress(),
      vault: await vault.getAddress(),
      unprotectedVault: await naked.getAddress(),
    },
  };
  const dir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${hre.network.name}.json`), JSON.stringify(out, null, 2));

  console.log("\nProtected HF:  ", ethers.formatEther(await vault.healthFactor()));
  console.log("Unprotected HF:", ethers.formatEther(await naked.healthFactor()));
  console.log("Budget:        ", ethers.formatUnits(await vault.budget(), 6), "tUSDC");
  console.log("\nSaved deployments/" + hre.network.name + ".json");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
