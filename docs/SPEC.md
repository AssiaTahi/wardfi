# WardFi — Specification (v1, frozen)

WardFi is an AI liquidation guardian for DeFi lending positions on Hedera.
It watches a borrower's health factor (HF), computes the possible rescue
actions, lets an LLM choose and explain one, and executes it on-chain through
a **Policy Vault** contract that limits what the agent is allowed to do.

## 1. Components

| Component | Role |
|---|---|
| `MockUSDC` | Plain ERC-20 test stablecoin (debt currency). |
| `MockWETH` | Plain ERC-20 test collateral. |
| `DemoOracle` | Single price source shared by lending, guardian and liquidator. Two modes: **live** (real ETH price pushed by a feeder) and **scripted** (replayable crash). |
| `MiniLend` | Minimal lending protocol: deposit collateral, borrow USDC, repay, liquidate below HF 1.0 with a liquidation penalty. |
| `Pool` | Constant-product AMM (x·y=k, 0.3% fee) WETH/USDC. Reserves 100–200× the typical rescue sale. |
| `PolicyVault` | Holds the owner's rescue budget and acts for the owner's position. The agent key can only call `repay` and `deleverage`. |
| Agent (Python) | Monitor → compute options → LLM decision → simulate → execute → notify → log to HCS. |
| Liquidator bot | Competing bot that liquidates any position below HF 1.0 (for the duel demo). |
| Dashboard | Side-by-side: unprotected position vs WardFi-protected position. |

## 2. Thresholds

| HF | Behaviour |
|---|---|
| ≥ 1.30 | Healthy. |
| < 1.30 | Alert (Discord). No repeat alert until HF > 1.35 (anti-burst). |
| < 1.15 | Act: bring HF back to target **1.40**. |
| < 1.05 | Emergency: the 20%/day cap is lifted (still within the pre-approved budget). `deleverage` becomes allowed. |
| < 1.02 | Budget exhausted → deleverage immediately, no waiting. |

## 3. Rescue budget and approvals

- The owner pre-approves a **rescue budget in the debt currency** (test USDC) deposited in the Policy Vault.
- Normal regime: the agent may use at most **20% of the debt per day** from the budget, without asking. It notifies on Discord afterwards.
- Human approval is needed only **beyond the budget**.
- Budget exhausted:
  - 1.05 > HF ≥ 1.02: ask the owner and wait up to 10 min. Monitoring continues during the wait; the "< 1.02" rule overrides the timer.
  - HF < 1.02: deleverage immediately (sell collateral, repay debt).
- Cooldown between interventions, except in emergency.

## 4. Decision process

1. Code computes candidate actions with their cost:
   - **Do nothing**: expected cost = P(liquidation) × penalty.
   - **Repay from budget** to target: cost ≈ capital tied up (repaying is not a loss).
   - **Deleverage** (sell collateral in the pool, repay): cost = fee + slippage.
2. Every action is **simulated** before execution (resulting HF, slippage).
3. The LLM receives the state + candidate options and returns structured JSON:
   `{ "action": "...", "amount": ..., "reason": "..." }`.
4. If the LLM times out or returns invalid output → deterministic fallback rule.
5. Every decision (inputs, choice, reason, tx hash) is logged to an **HCS topic** (audit trail).

## 5. Policy Vault guarantees (enforced on-chain)

- Agent can call only `repay(amount)` and `deleverage(amount)`, and only for the owner's position.
- No transfer of funds to any other address. Only the owner can `withdraw` and `pause`.
- `deleverage` only allowed when HF < 1.05.
- Deleverage quantity capped at what is needed to reach the target HF.
- Minimum output price computed **by the contract** from the oracle:
  max slippage = liquidation penalty − 1%, 0.3% pool fee included.
- The pool address is fixed in the contract; the agent cannot choose another pool.
- If a sale is refused (slippage too high), the agent retries with a smaller amount (lower target, e.g. 1.10).

Security test to demonstrate: **"stolen agent key → no withdrawal, no forced loss sale, no other pool."**

## 6. Oracle

- Mode `live`: real ETH/USD price (Pyth on Hedera testnet if available, otherwise a feeder script with its own key).
- Mode `scripted`: replayable crash scenario.
- The UI always shows **"PRIX RÉEL"** or **"SCÉNARIO SIMULÉ"**.
- Demo oracle only — in production WardFi reads the protocol's own oracle.

## 7. Operations

- Alert when the agent's HBAR balance is low.
- Alert when the rescue budget falls below 30%.
- Heartbeat message on HCS; dashboard shows "last sign of life".
- Known limit: if the agent is down, the position is not protected (optional external watchdog).

## 8. Work order

1. End-to-end loop (monitor → decide → act → notify → log).
2. Security tests.
3. Backup demo video.
4. Bonuses: adjustable pool depth, external watchdog (Cloudflare Worker + KV).
