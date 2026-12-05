# WardFi 🛡️

[![tests](https://github.com/AssiaTahi/wardfi/actions/workflows/tests.yml/badge.svg)](https://github.com/AssiaTahi/wardfi/actions/workflows/tests.yml)

**An AI guardian that keeps a DeFi loan from being liquidated — on Hedera.**

> Borrowers paid **$7.27M** in liquidation bonuses on Morpho on Base alone, in 30 days.
> I built the bot that liquidates. Then I built the agent that protects.

<sub>Source: my own read-only study for an earlier liquidation bot (on Base, where that bot ran):
13,612 Morpho Blue liquidations on Base from Oct 19 to Nov 18, 2026, read from on-chain logs through
an archive RPC; bonus = repaid × (LIF − 1) at the oracle price of the block; bad-debt cases excluded.
Own study (method above).
Liquidation penalties are the same problem on every chain with lending markets, Hedera included.</sub>

WardFi watches a lending position's health factor (HF). When it gets risky, deterministic code
computes and simulates every rescue option, **Claude chooses one and explains why**, and the
action is executed on Hedera through a **Policy Vault** — a contract that strictly limits what the
agent can do, **even if its key is stolen**. Every decision is written to a **Hedera Consensus
Service (HCS)** audit trail.

![WardFi duel on Hedera testnet: the unprotected loan paid $33.04 in liquidation penalties, the WardFi loan paid $0](docs/img/duel-result.png)
*Run 3 below (Dec 4, 17:49 CET, Claude Opus): same loan, same crash, same liquidator. The agent repaid from the owner's rescue budget (HF 1.14 → 1.40); the unprotected twin was liquidated once ($33.04).*

Built for ETHGlobal **Agentic Markets** (Dec 2026) — Hedera *Smartest DeFi Agent* track.

---

## For judges — 1 minute

| | |
|---|---|
| 🌐 **Live dashboard** | **[assiatahi.github.io/wardfi](https://assiatahi.github.io/wardfi/)** — public, read-only, rebuilt in your browser from Hedera testnet data only (positions via JSON-RPC, decisions from HCS, liquidations from the mirror node). Shows the latest demo run. |
| 🎥 Demo video | On the project's ETHGlobal showcase page: **[ethglobal.com/showcase/wardfi-m157g](https://ethglobal.com/showcase/wardfi-m157g)** (3:34, my own voice, English subtitles; the filmed duel is run 6 below) |
| 🧾 HCS audit trail (every decision + heartbeat) | [topic 0.0.11717279 on HashScan](https://hashscan.io/testnet/topic/0.0.11717279) |
| 🔐 Stolen agent key: 7 attacks refused on-chain | [docs/stolen-key-demo.md](docs/stolen-key-demo.md) |
| 🪪 ERC-8004 identity | agent **#244** in the official registry on Hedera testnet — [registration tx](https://hashscan.io/testnet/transaction/0xa4977906e4af9f62849c97c8f3052d7b1341d6b17908eb2b68baf2bef2b7bd88) |
| ▶️ Replay the duel | `npx hardhat run scripts/reset-demo.js --network hedera` then `node agent/feeder.js crash` (agent, liquidator and dashboard running — see [Run it](#run-it)) |

---

## Proof it works (Hedera testnet)

The demo runs a **duel**: two identical positions (1 WETH collateral, HF 1.5), the same price
crash, the same liquidator bot. One is guarded by WardFi, the other is not.

It is a race between **two competing agents** on the same chain: the WardFi guardian tries to
bring the health factor back up before it falls below 1.0, and an independent liquidator bot
(its own Hedera account and key, [agent/liquidator.js](agent/liquidator.js)) watches both positions
and liquidates the moment it can, for the 8% penalty. Neither knows what the other will do.

Each run starts from fresh positions (`scripts/reset-demo.js`). Penalties depend on how deep the
crash goes, so they differ between runs; the WardFi side was never liquidated.

| Run (Hedera testnet, CET) | Decisions by | Without WardFi | With WardFi |
|---|---|---|---|
| 1 · Dec 4, 10:23 · no rescue budget | Claude Haiku | liquidated, **$49.44** penalties | 0 liquidations · sold collateral 1.01 → 1.40, cost **$6.44** |
| 2 · Dec 4, 10:31 · with budget | Claude Haiku | liquidated 2×, **$49.53** penalties | 0 liquidations · repaid from budget, **$0** loss |
| 3 · Dec 4, 17:49 · with budget (screenshot above) | Claude Opus | liquidated 1×, **$33.04** penalties | 0 liquidations · repaid from budget, **$0** loss |
| 4 · Dec 5, 11:11 · with budget · Uniswap V2 | Claude Opus | liquidated 1×, **$29.91** penalties | 0 liquidations · repaid from budget, **$0** loss |
| 5 · Dec 5, 11:26 · no rescue budget · Uniswap V2 | Claude Opus, then the HF < 1.02 rule | liquidated 1×, **$30.06** penalties | 0 liquidations · sold 0.529 WETH **on the Uniswap V2 pair**, 1.01 → 1.40, cost **$5.87** (1.17% of the WETH's oracle value) |
| 6 · Dec 5, 16:35 · small budget (3% of the debt, $21) · Uniswap V2 · **the run filmed for the video** | Claude Opus, then the HF < 1.02 rule | liquidated 1×, **$28.00** penalties | 0 liquidations · repaid the whole budget 1.14 → 1.175, asked the owner at 1.04, then sold 0.529 WETH **on the Uniswap V2 pair**, 1.01 → 1.40, cost **$5.30** (1.17%) |

Runs 1–3 used the earlier homemade pool (only run 1 sold); runs 4–6 used the Uniswap V2 pair (runs 5 and 6 sold). Both held 60 WETH, re-centred on the oracle price.
An earlier no-budget run on Dec 5 (11:18) made the same sale, but its notification showed a stale
HF read; the agent now takes the HF from the vault's event in the transaction receipt.

On-chain evidence:

- **Run 6, the filmed duel** (Dec 5, 16:35–16:38 CET): Claude Opus repays the whole $21 budget at HF 1.14
  (risk score 95/100), HF → 1.175, "target 1.4 not reached: budget exhausted":
  [tx](https://hashscan.io/testnet/transaction/0xd37eb4155f13c4e325cd52950dbaab9031d3b9b61ef4090b62beab1b172baa08);
  asks the owner to top up at HF 1.041; at HF 1.010 the rule sells 0.529 WETH through `UniswapV2Pair.swap`,
  HF → 1.40, cost $5.30:
  [tx](https://hashscan.io/testnet/transaction/0xfd251fcd93f783d3a172ac3a5a426520b6caab67bfe44646a11545668a05f047) ·
  liquidator hits the unprotected twin, $28.00:
  [tx](https://hashscan.io/testnet/transaction/0x60b495d305caed8ec557c38c708ecfe69fe763932350b6d9dfe113f5a83d451f) ·
  decisions with reasons on HCS, messages #562 and #564 of [topic 0.0.11717279](https://hashscan.io/testnet/topic/0.0.11717279)
- **Run 5, Uniswap V2 swap**: budget empty, the agent asks the owner at HF 1.04, then at HF 1.01 the
  vault sells 0.529 WETH for 496.25 USDC through `UniswapV2Pair.swap` (pair events `Swap` and `Sync`
  in the receipt), HF 1.01 → 1.40. At the oracle price the WETH sold was worth $502.12, so the sale
  cost $5.87 (1.17%), Uniswap's 0.3% fee included; the vault's floor was $466.97 (oracle − 7%):
  [tx](https://hashscan.io/testnet/transaction/0x9c0b4a804602594647df44df5e7f0e1dcdd633409a41f4fc1206828b7a7289f9) ·
  liquidator hits the unprotected twin, $30.06:
  [tx](https://hashscan.io/testnet/transaction/0x0e05743b273a44e7f1f3d2475f87fb6ee82e4e976b05031dc074ca9680d79ad2)

- **Run 1** (no budget, 10:23): agent **asks the owner** at HF 1.04, then HF < 1.02 overrides the
  wait and it **sells collateral** 1.01 → 1.40 for $6.44:
  [tx](https://hashscan.io/testnet/transaction/0xff0a2d4366c39e4d7b018cd4f269cabec7215fed4d249a607af2cc05e065ebf9)
- **Run 2** (with budget, 10:31–10:34): agent repays from its rescue budget, HF 1.14 → 1.40:
  [tx](https://hashscan.io/testnet/transaction/0xa8c66a61018b083337b220cb37750b47dbcc7d12dcbc08c6d6ae00f7abe14542);
  later emergency repay at HF 1.04 → 1.21:
  [tx](https://hashscan.io/testnet/transaction/0x6bb2124f76a4973a7d550a4fee2f020d71a600a8f5041292f3f4523ce6b53d11)
- **Run 2**, liquidator hits the unprotected twin, $33.02 and $16.51 penalties:
  [tx 1](https://hashscan.io/testnet/transaction/0x04b60b804c49f5d34fe97783f50091e59462ebedc84452c3bca9c37352533896),
  [tx 2](https://hashscan.io/testnet/transaction/0x31afa9942b78b8ec6992abbc6c71dfd4e405d33faefde1dc2aa7095a3bb23fa0)
- **Stolen agent key, live on Hedera**: 7 attacks sent on-chain with the agent's key (withdraw
  budget, withdraw collateral, borrow, replace agent, change settings, forced loss sale, callback
  hijack) — **all refused by the Policy Vault** (`CONTRACT_REVERT_EXECUTED`), then the same key's
  only allowed action, a rescue, succeeds: [docs/stolen-key-demo.md](docs/stolen-key-demo.md)
- HCS audit trail (decisions + heartbeats, each stamped with the agent's ERC-8004 identity):
  [topic 0.0.11717279](https://hashscan.io/testnet/topic/0.0.11717279)
- **ERC-8004 identity**: WardFi is **agent #244** in the official ERC-8004 Identity Registry on
  Hedera testnet (`0x8004A818BFB912233c491871b3d84c89A494BD9e`), owned by the position owner:
  [registration tx](https://hashscan.io/testnet/transaction/0xa4977906e4af9f62849c97c8f3052d7b1341d6b17908eb2b68baf2bef2b7bd88) ·
  [agent card](agent-card/wardfi.agent.json)

Contract addresses: [deployments/hedera.json](deployments/hedera.json).

---

## How it works

```mermaid
flowchart LR
  O[DemoOracle<br/>live price / scripted crash] --> L[MiniLend]
  O -- re-centres in the same tx --> K[V2PoolKeeper]
  K -- mint/burn + sync --> P[Uniswap V2 pair<br/>tWETH/tUSDC]
  A[WardFi agent] -- reads HF, budget, pool --> L
  A -- options + state --> C[Claude<br/>JSON schema]
  C -- option_id + reason --> A
  A -- rescueRepay / rescueDeleverage --> V[Policy Vault]
  V -- repay --> L
  V -- swap in the fixed pair --> P
  A -- every decision + heartbeat --> H[HCS topic]
  A -- alerts --> D[Discord]
  X[Liquidator bot] -- liquidate HF < 1 --> L
```

| Component | File |
|---|---|
| Policy Vault — holds the position and the rescue budget, enforces the agent's limits | [contracts/PolicyVault.sol](contracts/PolicyVault.sol) |
| Minimal lending market (80% liquidation threshold, 8% penalty, 50% close factor) | [contracts/MiniLend.sol](contracts/MiniLend.sol) |
| **Uniswap V2** pair: official Uniswap V2 contracts, unmodified, deployed by us on Hedera testnet; and its demo keeper | [scripts/lib/uniswap-v2.js](scripts/lib/uniswap-v2.js), [contracts/V2PoolKeeper.sol](contracts/V2PoolKeeper.sol), [contracts/interfaces/IUniswapV2Pair.sol](contracts/interfaces/IUniswapV2Pair.sol) |
| Demo oracle, one source for protocol, guardian and liquidator | [contracts/DemoOracle.sol](contracts/DemoOracle.sol) |
| Agent loop: monitor → options → decide → simulate → act → notify → log | [agent/index.js](agent/index.js) |
| Option computation and simulation (deterministic) | [agent/options.js](agent/options.js) |
| Claude decision with structured output and fallback | [agent/brain.js](agent/brain.js), prompt [prompts/agent_system.md](prompts/agent_system.md) |
| HCS audit trail | [agent/hcs.js](agent/hcs.js) |
| Liquidator bot / oracle feeder | [agent/liquidator.js](agent/liquidator.js), [agent/feeder.js](agent/feeder.js) |
| Dashboard (one page: local mode via [dashboard/server.js](dashboard/server.js), public mode on GitHub Pages) | [docs/index.html](docs/index.html) |
| ERC-8004 agent card and registration | [agent-card/](agent-card/), [scripts/register-erc8004.js](scripts/register-erc8004.js) |
| Smoke-test contract (first deployment check on Hedera, not part of the demo) | [contracts/Ping.sol](contracts/Ping.sol) |

### Decision process

1. **Thresholds.** Alert below HF 1.30 (no repeat until HF > 1.35). Act below **1.15**, target **1.40**.
   Emergency below **1.05**. Deleverage immediately below **1.02**.
2. **Code computes the options**, each simulated with the same formulas as the contracts:
   - `do_nothing` — risk-weighted penalty = risk score × penalty. The **risk score** is a simple
     heuristic, not a probability: it compares the price drop needed to reach HF 1.0 with the largest
     drop of the last 10 minutes, capped at 95/100 so it never claims certainty. The model may only
     quote figures the code gives it.
   - `repay` — from the owner's pre-approved rescue budget, up to what reaches the target.
     Repaying is **not a loss**: it only ties up capital set aside for this.
   - `deleverage_XXX` — sell collateral in the pool to reach target XXX. Cost = fee + slippage
     vs the oracle. If the pool is too shallow, a lower target (1.30, 1.20, 1.10, 1.05) is proposed.
   - `ask_owner` — budget exhausted, 1.02 ≤ HF < 1.05: ask for a top-up and wait (monitoring
     continues; HF < 1.02 overrides the wait).
3. **Code decides which options are allowed** (policy), e.g. no sale above HF 1.05, and no sale
   in the 1.02–1.05 band before the owner was asked.
4. **Claude picks one option** by id and explains the trade-off in plain words
   (`messages.parse` with a JSON schema). It never invents amounts.
   If only one option is allowed, the model is not called.
5. **Deterministic fallback** if the model times out, errors or returns an unknown id — and
   **speed first when critical**: below HF 1.02 the rule acts at once, without waiting for the model.
6. **Simulate** the transaction (`staticCall`) — then send it. If the vault refuses a sale, retry
   with a smaller amount / lower target.
7. **Notify** (Discord) and **log** the full decision (inputs, options, choice, reason, tx) to HCS.

### Guardrails enforced on-chain by the Policy Vault

The contract re-checks everything at execution time, so a stale or wrong view from the agent
cannot hurt the owner:

- The agent can only call `rescueRepay` and `rescueDeleverage`, for this position only.
- **No withdrawal to any address.** Only the owner withdraws, borrows, changes the agent, pauses.
- Repay is trimmed on-chain to what reaches HF 1.40, to the budget, and to **20% of the debt per day**
  unless HF < 1.05.
- Deleverage only below HF 1.05, must not overshoot the target, sells only in the **pool fixed at
  deployment**, and the **minimum price is computed by the contract from the oracle**:
  max slippage = liquidation penalty − 1% (7%), pool fee included.
- Owner pause stops the agent.

Tested in [test/wardfi.test.js](test/wardfi.test.js) (19 contract tests) and
[test/agent.test.js](test/agent.test.js) (15 agent-logic tests) — 34 in total, run on every push. Including:
*"stolen agent key cannot withdraw budget, collateral, borrow, or change settings"*,
*"cannot force a loss-making sale while the position is safe"*,
*"repay is refused if the price recovered since the agent read it"*,
*"deleverage is refused if the pool price is stale and too low vs the oracle"*, and the duel.

### Uniswap V2 integration

The Policy Vault's emergency sale is a **real Uniswap V2 swap**. It uses the **official Uniswap V2
contracts, unmodified, deployed by us on Hedera testnet** (`UniswapV2Factory` and `UniswapV2Pair`, from
the published build of `@uniswap/v2-core` 1.0.1; there is no Uniswap deployment of its own on Hedera).
The vault is bound at deployment to one tWETH/tUSDC pair and calls it directly (no router needed).
Our MIT contracts never import Uniswap code: they call the pair through our own interface
([IUniswapV2Pair.sol](contracts/interfaces/IUniswapV2Pair.sol)).

Built during the hackathon: work on WardFi started on Dec 3, 2026 at 18:01 Paris time (CET), right
after the official start at 18:00; first commit at 19:02. The Uniswap V2 integration was added on Dec 5, 2026.

On Hedera testnet:
[UniswapV2Factory](https://hashscan.io/testnet/contract/0xb8A375fE47648a3136F908bF1896A94Bbec5C6fe) ·
[UniswapV2Pair tWETH/tUSDC](https://hashscan.io/testnet/contract/0x25A0b1ee502eDc981A74Ef98539F8a6a03730848) ·
[V2PoolKeeper](https://hashscan.io/testnet/contract/0x6B7c599b02AB2D4E44211Bbee78Ede1dBDb97C74) ·
[pair seeded through `pair.mint`](https://hashscan.io/testnet/transaction/0x3d1b333d40400b212764e31efb96d280cb4a9ede3214dd1ba3cd9ddc23633147)

- **Swap** ([PolicyVault.sol](contracts/PolicyVault.sol), `onCollateralWithdrawn`): the vault reads
  `getReserves()`, quotes with Uniswap V2's formula (0.3% fee), refuses if the quote is below its own
  minimum (oracle price − 7%), transfers the WETH to the pair and calls `pair.swap(...)`. A stolen
  agent key cannot pick another pool or a worse price.
- **Simulation** ([agent/options.js](agent/options.js), `poolOut`): the agent simulates each sale with
  the same formula; a test checks it against the pair on-chain ([test/agent.test.js](test/agent.test.js)).
- **Demo keeper** ([V2PoolKeeper.sol](contracts/V2PoolKeeper.sol)): a testnet has no arbitrageurs, so
  each oracle update re-centres the pair on the new price in the same transaction (mint or burn the
  test tokens held by the pair, then `pair.sync()`). The first call seeds the pair through `pair.mint`.
  On mainnet, arbitrageurs do this job and the keeper is not needed.
- Deployment: [scripts/lib/uniswap-v2.js](scripts/lib/uniswap-v2.js); migration of the live demo:
  [scripts/migrate-uniswap-v2.js](scripts/migrate-uniswap-v2.js). Addresses: `pool` (the pair),
  `poolKeeper` and `uniswapV2Factory` in [deployments/hedera.json](deployments/hedera.json).

### Why Hedera

- **HCS** gives a cheap, ordered, public audit trail of every agent decision and heartbeat.
- **ERC-8004 on Hedera**: the agent has a portable on-chain identity (agent #244) whose card
  points to its audit trail and its Policy Vault, so anyone can check who acted and under which rules.
- **Fixed, low fees**: a guardian that may need to act during a crash has predictable costs.
- Transactions are ordered by consensus, with no gas-price priority auction: a liquidator cannot
  buy priority by paying higher fees. Both can still race for the same consensus round (see Limits).

---

## Run it

Requirements: Node 20+, a Hedera testnet account (ECDSA) with test HBAR, an Anthropic API key.

```bash
npm install
cp .env.example .env        # fill OWNER_PRIVATE_KEY, HEDERA_ACCOUNT_ID, ANTHROPIC_API_KEY
npx hardhat compile
npx hardhat test            # 34 tests (contracts + agent logic), no keys needed

node scripts/gen-keys.js                           # separate keys for agent / liquidator / feeder
npx hardhat run scripts/deploy.js --network hedera # funds the role accounts with HBAR, deploys all (incl. Uniswap V2)
node scripts/create-topic.js                       # HCS audit topic
node scripts/register-erc8004.js                   # ERC-8004 identity (official registry on Hedera testnet)

# demo — four long-running processes, one terminal each
node dashboard/server.js                           # http://localhost:8787
node agent/liquidator.js
node agent/index.js
node agent/feeder.js crash                         # or: live (real ETH price)

# then, once
node scripts/stolen-key-demo.js                    # attacks with the agent key, all refused on-chain

# replay with fresh positions
npx hardhat run scripts/reset-demo.js --network hedera
BUDGET_PCT=0 npx hardhat run scripts/reset-demo.js --network hedera   # no budget → ask owner, then sell
BUDGET_PCT=0 POOL_DEPTH=6 npx hardhat run scripts/reset-demo.js --network hedera   # shallow pool → lower target (the test in Limits)
```

Useful env: `ANTHROPIC_MODEL` (default `claude-haiku-5-5`; the demo uses `claude-opus-5-5`),
`DISCORD_WEBHOOK_URL`, `AGENT_ASK_WAIT_S` (default 600).

## Limits (honest)

- **Demo oracle and demo market.** In production WardFi would read the lending protocol's own
  oracle and act on a real market. The Uniswap V2 pair is real, but its liquidity is test tokens, and it is
  re-centred on the oracle at each price update (standing in for arbitrageurs, which a testnet does not have).
- **If the agent is down, the position is not protected.** The dashboard shows the "last sign of
  life" (HCS heartbeat); an external watchdog is listed below.
- The risk score for "do nothing" is a simple heuristic, not a price model.
- **The HCS topic has no submit key**, so anyone can post to it. The public dashboard only trusts
  messages paid by the WardFi operator account (0.0.11666602) and escapes all message text. A
  production topic would set a submit key.
- The public dashboard shows the **latest demo run**; the agent runs on the builder's machine
  during demos, so between demos it reads "agent offline".
- **A single price gap from "healthy" to "below 1.0"** (e.g. −13% in one oracle update) cannot be
  defended by any guardian that reacts after the update: guardian and liquidator then race for the
  same block. WardFi narrows the window (3 s polling below HF 1.15, and below HF 1.02 it acts on the
  deterministic rule at once instead of waiting seconds for the model), and the rescue budget lets
  it act early, at HF 1.15. Seen on testnet with an artificial gap; fixed in the demo scenario.
- **Shallow pool**: when a sale back to 1.40 would cost more than the vault allows (oracle − 7%),
  the agent lowers its target (1.30 → 1.20 → 1.10 → 1.05). Each new sale starts again from 1.40.
  Tested on Hedera with a 6 WETH pool and no budget (`BUDGET_PCT=0 POOL_DEPTH=6`): the first sale only reached 1.10 (1.01 → 1.10); at the next
  price step the debt was smaller, so the sale needed to reach 1.40 fit within the limit (1.035 → 1.40).

## Later (ideas not in scope for the hackathon)

- External watchdog (Cloudflare Worker + KV) alerting when heartbeats stop.
- Uniswap v4 hook version of the rescue.
- x402 pay-per-rescue; ERC-8004 reputation feedback after each rescue; HCS-14 identity.
- **WardFi Policy Vault** as a general pattern: AI agents acting on-chain, only within limits
  the owner set and the contract enforces.

## What is new vs. reused

**Written during the hackathon, from scratch.** Work started on Dec 3, 2026 at 18:01 Paris time (CET),
right after the official start at 18:00; first commit at 19:02.
- All contracts in [contracts/](contracts/): `PolicyVault`, `MiniLend`, `V2PoolKeeper`, `DemoOracle`, `MockERC20`, `Ping`
  (and the minimal `IUniswapV2Pair` interface). Until Dec 5 a homemade `DemoPool` (x·y=k) stood where the Uniswap V2 pair is now.
- The agent ([agent/](agent/)): monitoring loop, option computation and simulation, decision policy,
  Claude integration, fallback rule, HCS logging, notifications, liquidator bot, oracle feeder.
- The dashboard ([docs/index.html](docs/index.html), [dashboard/server.js](dashboard/server.js)), all scripts ([scripts/](scripts/)), the tests ([test/](test/)),
  the agent card ([agent-card/](agent-card/)), and all documentation.
- Nothing was copied from my earlier liquidation bot; only the idea and the experience come from it.

**Reused (third-party, not written by me):**
- [OpenZeppelin Contracts 5](https://github.com/OpenZeppelin/openzeppelin-contracts) — ERC-20, Ownable, SafeERC20.
- [Uniswap V2 core](https://github.com/Uniswap/v2-core) (`@uniswap/v2-core` 1.0.1, GPL-3.0) — official `UniswapV2Factory`
  and `UniswapV2Pair`, unmodified, deployed by us on Hedera testnet from the published build (npm dependency,
  not copied into this repo); our contracts call them through our own interface.
- [Hardhat](https://hardhat.org/) and [ethers.js](https://docs.ethers.org/) — build, test, deploy.
- [Anthropic SDK](https://github.com/anthropics/anthropic-sdk-typescript) and Claude models — decisions at runtime.
- [Hedera SDK](https://github.com/hiero-ledger/hiero-sdk-js) — HCS topic and messages.
- The **official ERC-8004 Identity Registry** already deployed on Hedera testnet
  (`0x8004A818…BD9e`, [erc-8004-contracts](https://github.com/erc-8004/erc-8004-contracts)) — we only call it.
- Public price API (Coinbase spot) for the live ETH price; Hedera mirror node for reads.
- AI assistance during development: see [AI_USAGE.md](AI_USAGE.md).

## AI usage

See [AI_USAGE.md](AI_USAGE.md) and [prompts/](prompts/).

## License

MIT — see [LICENSE](LICENSE). Third-party code is not copied into this repository: Uniswap V2
core (GPL-3.0) is an npm dependency (`@uniswap/v2-core`, with its own license file), deployed
unmodified from its published build and called through our own MIT interface.
