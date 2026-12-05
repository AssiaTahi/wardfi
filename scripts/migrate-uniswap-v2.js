// Replace the demo constant-product pool with a real Uniswap V2 pair on the
// existing deployment (same tokens, oracle and lending market).
// Usage: npx hardhat run scripts/migrate-uniswap-v2.js --network hedera
// Then: npx hardhat run scripts/reset-demo.js --network hedera (new vaults bound to the pair)
const hre = require("hardhat");
const fs = require("fs");
const path = require("path");
const { ethers } = hre;
const { deployUniswapV2 } = require("./lib/uniswap-v2");

const E = (n) => ethers.parseEther(String(n));

async function send(label, txPromise) {
  const rc = await (await txPromise).wait();
  console.log(`  ✓ ${label}  ${rc.hash}`);
  return rc;
}

async function main() {
  const file = path.join(__dirname, "..", "deployments", `${hre.network.name}.json`);
  const dep = JSON.parse(fs.readFileSync(file, "utf8"));
  if (dep.contracts.poolKeeper) throw new Error("Already migrated to Uniswap V2");
  const [owner, , , feeder] = await ethers.getSigners();
  const at = (name, addr) => ethers.getContractAt(name, addr, owner);
  const usdc = await at("MockERC20", dep.contracts.usdc);
  const weth = await at("MockERC20", dep.contracts.weth);
  const oracle = await at("DemoOracle", dep.contracts.oracle);
  const oldPool = dep.contracts.pool;

  console.log("Deploying Uniswap V2 (Uniswap's published bytecode)…");
  const { factory, pair } = await deployUniswapV2(owner, dep.contracts.weth, dep.contracts.usdc, { gasLimit: 6_000_000 });
  console.log(`  ✓ UniswapV2Factory ${await factory.getAddress()}\n  ✓ UniswapV2Pair   ${await pair.getAddress()}`);

  const keeper = await (await ethers.getContractFactory("V2PoolKeeper")).deploy(
    await pair.getAddress(), dep.contracts.weth, dep.contracts.usdc, dep.contracts.oracle, feeder.address
  );
  await keeper.waitForDeployment();
  console.log(`  ✓ V2PoolKeeper    ${await keeper.getAddress()}`);

  await send("keeper may mint tUSDC", usdc.setMinter(await keeper.getAddress(), true));
  await send("keeper may mint tWETH", weth.setMinter(await keeper.getAddress(), true));
  await send("seed the pair: 60 WETH at oracle price", keeper.setDepth(E(60), { gasLimit: 1_000_000 }));
  await send("keeper = oracle", keeper.setKeeper(dep.contracts.oracle));
  await send("oracle re-centres the pair on every update", oracle.setSyncTarget(await keeper.getAddress()));
  await send("old pool loses mint rights (tUSDC)", usdc.setMinter(oldPool, false));
  await send("old pool loses mint rights (tWETH)", weth.setMinter(oldPool, false));

  dep.previousPools = [...(dep.previousPools || []), { note: "demo x·y=k pool, replaced by Uniswap V2", pool: oldPool }];
  dep.contracts.pool = await pair.getAddress();
  dep.contracts.poolKeeper = await keeper.getAddress();
  dep.contracts.uniswapV2Factory = await factory.getAddress();
  fs.writeFileSync(file, JSON.stringify(dep, null, 2));
  console.log(`\nPair reserves: ${ethers.formatEther(await keeper.reserveWeth())} WETH / ${ethers.formatUnits(await keeper.reserveUsdc(), 6)} USDC`);
  console.log("deployments updated. Next: scripts/reset-demo.js");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
