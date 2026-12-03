# WardFi 🛡️

**An AI guardian that keeps your DeFi loan from being liquidated — on Hedera.**

> $6.64M of liquidation penalties were paid on Base in 30 days.
> I built the bot that liquidates. Then I built the agent that protects.

WardFi watches a lending position's health factor, computes the possible
rescue actions, lets an AI choose and explain one, and executes it on-chain
through a **Policy Vault** that strictly limits what the agent can do — even
if its key is stolen.

🚧 Work in progress — ETHGlobal Agentic Markets hackathon (Dec 3–6, 2026).

## Docs

- Specification: [docs/SPEC.md](docs/SPEC.md)
- AI usage: [AI_USAGE.md](AI_USAGE.md)

## Later (ideas not in scope for the hackathon)

- Uniswap v4 hook version of the rescue.
- x402 pay-per-rescue.

## License

MIT — see [LICENSE](LICENSE). If third-party code with its own license
(e.g. Uniswap V2, GPL-3.0) is added, it will live in its own folder with its
original license file, and be listed here.
