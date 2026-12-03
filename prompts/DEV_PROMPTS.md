# Development prompts (log)

Main instructions given to the coding assistant, in order.

1. **Dec 3, 18:00** — "Set up the repo: .gitignore with .env before the first
   commit, a pre-commit hook that blocks secrets (sk-ant-, hex/DER keys), the
   frozen spec in docs/SPEC.md, AI_USAGE.md, then deploy a tiny contract on
   Hedera testnet to check the toolchain."

2. **Dec 3, ~19:00** — "Write the contracts from docs/SPEC.md: mock tokens,
   demo oracle (live/scripted), a minimal lending market with an 8% liquidation
   penalty, an x·y=k pool, and the Policy Vault that enforces the agent's
   limits on-chain (repay/deleverage only, daily cap, emergency rules,
   oracle-based minimum price, fixed pool, owner-only withdrawals, pause)."
3. **Dec 3, ~19:00** — "Write tests for every Policy Vault rule, including the
   stolen-agent-key case and the liquidator-vs-guardian duel."
4. **Dec 3, ~20:30** — "Deploy everything on Hedera testnet with separate keys
   per role (owner, agent, liquidator, oracle feeder); the real ETH price at start."
5. **Dec 3, ~21:00** — "Write the agent: read state, compute and simulate the
   options in code, let Claude choose one with a JSON schema and explain it,
   deterministic fallback on timeout/invalid answer, simulate before sending,
   retry smaller if the vault refuses a sale, anti-burst alerts, HCS audit
   trail and heartbeat, low-HBAR and low-budget alerts. Plus a competing
   liquidator bot and an oracle feeder (live price / replayable crash)."
   The agent's runtime prompt is in prompts/agent_system.md.
