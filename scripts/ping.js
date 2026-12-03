// Smoke test: deploy Ping on Hedera testnet, call ping(), read count.
// Usage: npx hardhat run scripts/ping.js --network hedera
const hre = require("hardhat");

async function main() {
  const [owner] = await hre.ethers.getSigners();
  if (!owner) throw new Error("OWNER_PRIVATE_KEY missing in .env");
  const bal = await hre.ethers.provider.getBalance(owner.address);
  console.log("Owner:", owner.address, "balance:", hre.ethers.formatEther(bal), "HBAR");

  const Ping = await hre.ethers.getContractFactory("Ping");
  const ping = await Ping.deploy();
  await ping.waitForDeployment();
  const addr = await ping.getAddress();
  console.log("Ping deployed at:", addr);

  const tx = await ping.ping();
  const rc = await tx.wait();
  console.log("ping() tx:", rc.hash);
  console.log("count =", (await ping.count()).toString());
  console.log("HashScan:", `https://hashscan.io/testnet/contract/${addr}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
