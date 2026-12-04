// Fill the empty role keys in .env (agent, liquidator, oracle feeder) with fresh random keys.
// Keys are written to .env only (git-ignored) and never printed; addresses are printed.
// Usage: node scripts/gen-keys.js
const fs = require("fs");
const path = require("path");
const { Wallet } = require("ethers");

const file = path.join(__dirname, "..", ".env");
let env = fs.readFileSync(file, "utf8");
for (const n of ["AGENT_PRIVATE_KEY", "LIQUIDATOR_PRIVATE_KEY", "ORACLE_FEEDER_PRIVATE_KEY"]) {
  const re = new RegExp(`^${n}=(.*)$`, "m");
  const m = env.match(re);
  if (!m) throw new Error(`${n} line missing in .env`);
  if (m[1].trim()) {
    console.log(`${n} already set → ${new Wallet(m[1].trim()).address}`);
    continue;
  }
  const w = Wallet.createRandom();
  env = env.replace(re, `${n}=${w.privateKey}`);
  console.log(`${n} created → ${w.address}`);
}
fs.writeFileSync(file, env);
