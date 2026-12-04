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
6. **Dec 4, morning** — "Add a script to replay the demo with fresh positions.
   Test the no-budget path on Hedera." Two issues found on testnet and fixed:
   the model was called even when only one option was allowed, and it could
   sell collateral in the 1.02–1.05 band where the spec says to ask the owner
   first — now the code filters the allowed options before the model chooses.
7. **Dec 4, morning** — "Remove the oracle/pool race at the root: the oracle
   re-centres the demo pool in the same transaction."
8. **Dec 4, ~10:30** — "Build a dashboard for the demo video: both positions
   side by side with HF gauges, the oracle mode label (PRIX RÉEL / SCÉNARIO
   SIMULÉ), penalties vs rescue cost, the agent's latest decision with all
   options and the chosen one, an activity feed, the HCS audit trail and a
   'last sign of life' indicator."
9. **Dec 4, ~11:00** — "Write the README for the judges: proof links on
   HashScan, architecture, the decision process step by step, on-chain
   guardrails with the tests that prove them, how to run, honest limits."
10. **Dec 4, ~11:45** — "Dashboard fixes from review: explain 'liquidated 2×',
    red liveness after 60 s, budget-empty alert, target-miss reason, real
    network fees."
11. **Dec 4, ~12:00** — "ERC-8004 level 1 (time box 2 h): register the agent in
    the official ERC-8004 Identity Registry on Hedera testnet with an agent card
    pointing to the HCS audit trail; stamp the identity on every HCS message."
12. **Dec 4, ~12:20** — "Live 'stolen agent key' demo on Hedera: send each attack
    on-chain so the refusal is visible on HashScan, then show the one allowed
    action succeeding with the same key."
13. **Dec 4, ~12:30** — "Measure Opus latency/cost on a full demo; test a shallow
    pool." Found on Hedera: (a) the option search missed small sales in a shallow
    pool (HF is not monotonic in the amount sold) — fixed, plus a 1.05 fallback
    target; (b) the liquidator beat the agent after an artificial −13% gap in the
    crash script — fixed the script (precomputed path) and added a critical fast
    path (rule acts at once below HF 1.02) and 3 s polling below HF 1.15.
14. **Dec 4, ~15:30** — "Add a GitHub Actions workflow that runs the 33 local
    tests on every push, with no keys, no testnet and no LLM call."
15. **Dec 4, ~19:00** — From the claude.ai review of the dashboard screenshots:
    "The model must only quote figures computed by code. Keep the liquidated side
    red. Explain why the protected HF is below 1.40 after a rescue. Clear the
    previous run's decision after a reset."
16. **Dec 4, ~19:30** — From the same review: "Call it a risk score, not a
    probability, everywhere: code, prompt, dashboard, README."
17. **Dec 4, ~21:00** — "ETHGlobal finalists need a live demo link. Publish a
    public, read-only dashboard on GitHub Pages that reads Hedera directly (no
    backend, no keys)." Added during the work: trust only HCS messages paid by
    the operator account (the topic has no submit key) and escape all HCS text.
18. **Dec 4, ~22:00** — From the claude.ai review of the repository: "Say exactly
    what happened before the start, attribute AI use file by file, give the
    source of the $7.27M figure, and do not mix the numbers of different demo
    runs."
