# Uniswap feedback (ETHGlobal Agentic Markets)

**What WardFi uses:** the official Uniswap V2 contracts (`UniswapV2Factory`, `UniswapV2Pair` from
`@uniswap/v2-core` 1.0.1), unmodified, deployed by me on Hedera testnet. WardFi's Policy Vault sells
collateral through `pair.swap` in an emergency, to save a loan from liquidation. Code:
[contracts/PolicyVault.sol](contracts/PolicyVault.sol), [contracts/V2PoolKeeper.sol](contracts/V2PoolKeeper.sol),
[scripts/lib/uniswap-v2.js](scripts/lib/uniswap-v2.js). Details in the README, section "Uniswap V2 integration".

**Timeline:** work on WardFi started on Dec 3, 2026 at 18:01 Paris time (CET), right after the
official start at 18:00; first commit at 19:02. The Uniswap V2 integration was added on Dec 5, 2026.

## What worked well

- The npm package ships the compiled contracts (ABI and bytecode), so I could deploy the official
  Factory and Pair without copying the source and without a second Solidity compiler (v2-core uses 0.5.16).
- Calling the pair directly, without the router, is simple: read `getReserves()`, transfer the
  token in, call `swap()`. My vault does this in a few lines and keeps its own price check.
- The V2 `getAmountOut` formula is easy to reproduce off-chain: my agent's simulation matches the
  pair on-chain to the cent, and a local test checks it.
- The pair's `Swap` and `Sync` events make the proof easy to show on a block explorer.

## What was harder

- I did not find an official Uniswap deployment on Hedera, so I deployed my own Factory and pair.
  On the positive side, SaucerSwap, the leading DEX on Hedera, started as a Uniswap V2 fork (its V1),
  which shows the V2 design works well there. A short
  guide "deploy v2-core from the npm build on a new EVM chain" would have saved time.
- A testnet has no arbitrageurs, so the pair's price drifts away from the oracle. I wrote a small
  demo keeper that mints or burns the test tokens held by the pair and calls `sync()` after each
  oracle update. An official example of this pattern for test environments would help hackathon teams.
- Finding which version to use (V2, V3 or V4) for a simple, auditable swap from a contract took some
  reading; a one-page comparison "which version for which use" would help.

## Overall

Overall, Uniswap V2 was the right choice for this project: simple to call from a contract, easy to
verify, and transparent on the explorer. Using it for a real rescue, and not just a test swap, made me
appreciate how much a clean, minimal design matters when an agent has to act fast.
