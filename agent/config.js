// Shared configuration: env, contracts, thresholds.
const path = require("path");
const fs = require("fs");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const { ethers } = require("ethers");

const ROOT = path.join(__dirname, "..");
const NETWORK = process.env.WARDFI_NETWORK || "hedera";
const deployments = JSON.parse(fs.readFileSync(path.join(ROOT, "deployments", `${NETWORK}.json`), "utf8"));

function abi(name) {
  const p = path.join(ROOT, "artifacts", "contracts", `${name}.sol`, `${name}.json`);
  if (!fs.existsSync(p)) throw new Error(`Missing ABI for ${name}. Run: npx hardhat compile`);
  return JSON.parse(fs.readFileSync(p, "utf8")).abi;
}

const provider = new ethers.JsonRpcProvider(
  process.env.HEDERA_RPC_URL || "https://testnet.hashio.io/api",
  Number(process.env.HEDERA_CHAIN_ID || 296),
  { staticNetwork: true }
);

function wallet(envName) {
  const k = process.env[envName];
  if (!k) throw new Error(`${envName} missing in .env`);
  return new ethers.Wallet(k, provider);
}

function contracts(runner = provider) {
  const c = deployments.contracts;
  return {
    usdc: new ethers.Contract(c.usdc, abi("MockERC20"), runner),
    weth: new ethers.Contract(c.weth, abi("MockERC20"), runner),
    oracle: new ethers.Contract(c.oracle, abi("DemoOracle"), runner),
    lend: new ethers.Contract(c.lend, abi("MiniLend"), runner),
    pool: new ethers.Contract(c.poolKeeper, abi("V2PoolKeeper"), runner), // reserves of the Uniswap V2 pair
    vault: new ethers.Contract(c.vault, abi("PolicyVault"), runner),
    unprotectedVault: new ethers.Contract(c.unprotectedVault, abi("PolicyVault"), runner),
  };
}

// Health-factor thresholds (see docs/SPEC.md §2)
const T = {
  ALERT: 1.3,
  REARM: 1.35, // anti-burst: no new alert until HF goes back above this
  ACT: 1.15,
  EMERGENCY: 1.05,
  CRITICAL: 1.02,
  TARGET: 1.4,
  FALLBACK_TARGETS: [1.4, 1.3, 1.2, 1.1, 1.05], // lower target if the pool is too shallow
};

const LIQ = { LT: 0.8, PENALTY: 0.08, CLOSE_FACTOR: 0.5, MAX_SLIPPAGE: 0.07, POOL_FEE: 0.003 };

module.exports = { ROOT, NETWORK, deployments, provider, wallet, contracts, abi, T, LIQ, ethers };
