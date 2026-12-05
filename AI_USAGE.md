# AI usage

ETHGlobal asks projects to say where and how AI tools were used. This page does that file by file.

## My role

I directed and supervised the whole project. I used two AI assistants, Claude Code to write the code and Claude (claude.ai) to review it, and I made them check each other. This process caught real mistakes from both assistants. I created the accounts and the main keys, ran and checked every demo on Hedera testnet, and recorded the video with my own voice. The code was written by Claude Code under my direction; the design decisions, the supervision and the final choices are mine.

## Tools

| Tool | Used for |
|---|---|
| **Claude Code** (Anthropic; model Claude Opus 5.5) | Coding assistant in my terminal. It wrote the code and docs in this repository, step by step, from my instructions, and ran the commands I approved. |
| **Claude on claude.ai** (Anthropic) | Second reviewer. I pasted its reviews of the design, the README and the dashboard into Claude Code, and decided which points to apply. Examples: renaming "liquidation risk %" to "risk score" (it is a heuristic, not a probability), and adding this file-by-file table. |
| **Claude API** (claude-opus-5-5 for the demo, claude-haiku-5-5 in development) | Inside the product, at runtime: the agent asks Claude to choose one of the rescue options computed by code and to explain why. See [AI inside the product](#ai-inside-the-product). |

## Timeline: what happened before the start

- Before the official start, I brainstormed the idea and its main parameters in chat. No code,
  files or designs were created before the official start on Dec 3, 2026 at 18:00 Paris time (CET).
  Work started at 18:01 (first file); first commit at 19:02. The written specification
  ([docs/SPEC.md](docs/SPEC.md)) was created at 18:49.
- Nothing comes from my earlier liquidation bot except the idea, the experience and the market study
  quoted at the top of the README. No code was copied from it.

## File by file

"Claude Code" in the second column means Claude Code wrote the file's content. I did not write code by
hand. My part was to direct, decide, review, run and test.

| Files | Written by | My part |
|---|---|---|
| [docs/SPEC.md](docs/SPEC.md) | Claude Code, from the design I chose | Every design decision in it: thresholds, limits, budget logic, what the agent may do |
| [contracts/](contracts/): `PolicyVault`, `MiniLend`, `V2PoolKeeper` (Uniswap V2 keeper), `DemoOracle`, `MockERC20`, `Ping` | Claude Code | Rules to enforce, reviewed the behaviour, deployed and tested on Hedera testnet |
| [agent/](agent/): monitoring loop, options, policy, Claude call, fallback, HCS, notifications, liquidator, feeder | Claude Code | Decision rules and thresholds, Discord alerts instead of Telegram, ran every demo and reported what looked wrong |
| [prompts/agent_system.md](prompts/agent_system.md): the agent's system prompt | Claude Code | Reviewed it; asked for the rule "the model may only quote figures computed by code" |
| [test/](test/): 34 tests | Claude Code | Asked for the stolen-key and duel cases; ran them |
| [docs/index.html](docs/index.html), [dashboard/server.js](dashboard/server.js): dashboard | Claude Code | Watched it during demos and asked for fixes (flicker, colours, labels); enabled the public version on GitHub Pages |
| [scripts/](scripts/): deploy, reset, keys, HCS topic, ERC-8004 registration, stolen-key demo | Claude Code | Created the Hedera accounts, held the keys, approved and ran each on-chain step |
| [.github/workflows/tests.yml](.github/workflows/tests.yml) | Claude Code | Committed it on github.com (my token cannot push workflow files) |
| [agent-card/](agent-card/): ERC-8004 card and logo | Claude Code | Registered the agent (#244) from my owner account |
| README.md, this file, [docs/stolen-key-demo.md](docs/stolen-key-demo.md) | Claude Code | Reviewed the content, with the help of Claude on claude.ai |
| Demo video (recorded Dec 5) | **Me** | Recorded: my own voice and my screen recording of the live duel (run 6 in the README). Claude Code helped with the script, the English subtitles and the editing (FFmpeg) |

## Decisions I made

Claude Code or the claude.ai reviewer often proposed the options; choosing between them was my job.
Some of these choices went against the first proposal.

| Date | Decision |
|---|---|
| Dec 2 | Build the opposite of my liquidation bot, a guardian for borrowers, on Hedera, aiming at the *Smartest DeFi Agent* prize |
| Dec 2 | The daily repay cap is a **percentage of the debt** (20%/day), not a fixed $50 that would not scale with the loan |
| Dec 2 | When the budget is empty, **sell just enough collateral**: the slippage costs less than the 5–10% liquidation penalty |
| Dec 2 | Never claim that splitting a sale lowers slippage: without arbitrageurs on a testnet, it is not true |
| Dec 2 | A **duel** for the demo (same loan with and without WardFi, same liquidator), and the AI budget (~€5 of API credits; Haiku in development, Opus for the demo) |
| Dec 3 | Alerts go to **Discord**, not Telegram, after my Telegram account was locked |
| Dec 4 | Video in **French, my own voice**, with English subtitles; ERC-8004 and x402 only with strict time limits |
| Dec 4 | The AI **may only quote figures computed by code**, and the "risk" is called a **risk score** (a heuristic, not a probability), suggested by the reviewer and applied everywhere |
| Dec 4 | Which partner prizes to apply for and which to drop (ENS: another chain; ParticleCS: would replace the core) |

**Keys.** I created the owner account's private key, the Anthropic API key and the Discord webhook
myself, and pasted them into a local `.env` file. The three role keys (agent, liquidator, oracle
feeder) were generated on my machine by [scripts/gen-keys.js](scripts/gen-keys.js), which writes them
straight into `.env` and prints only the public addresses. No key value was ever shown to the AI; the
scripts read them from `.env` to sign transactions. The `.env` file is never committed to GitHub.

**Done by me:** the Hedera testnet account, the GitHub repository settings,
and the choice of which partner prizes to apply for.

## AI inside the product

WardFi's agent calls the Anthropic API (Claude) at runtime to **choose and explain** a rescue action
among options computed by deterministic code. It never invents amounts: a policy layer in code
removes the options the owner's rules forbid, and the PolicyVault contract re-checks everything on
chain. If the model fails or times out, a deterministic fallback rule decides; below HF 1.02 the rule
acts without calling the model. The prompt is in [prompts/agent_system.md](prompts/agent_system.md).

## Prompts and specs

- Specification given to Claude Code: [docs/SPEC.md](docs/SPEC.md)
- Main prompts used during development: [prompts/DEV_PROMPTS.md](prompts/DEV_PROMPTS.md)
