require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

const keys = (...names) =>
  names.map((n) => process.env[n]).filter((k) => k && k.length > 0);

module.exports = {
  solidity: {
    version: "0.8.24",
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" },
  },
  networks: {
    hedera: {
      url: process.env.HEDERA_RPC_URL || "https://testnet.hashio.io/api",
      chainId: Number(process.env.HEDERA_CHAIN_ID || 296),
      accounts: keys(
        "OWNER_PRIVATE_KEY",
        "AGENT_PRIVATE_KEY",
        "LIQUIDATOR_PRIVATE_KEY",
        "ORACLE_FEEDER_PRIVATE_KEY"
      ),
      timeout: 120000,
    },
  },
};
