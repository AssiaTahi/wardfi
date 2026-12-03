# AI usage

This project was built with the help of an AI coding assistant
(**Claude Code**, model Claude Opus 5.5, by Anthropic).

## How AI was used

- **Design discussion**: the idea and design choices (thresholds, Policy Vault
  limits, anti-sandwich rules, budget logic) were discussed on Dec 2 with the
  assistant and with a second AI reviewer. All code and documents in this
  repository were created **after the official start** (Dec 3, 18:00 CET).
- **Code generation**: the assistant wrote most of the contracts, the agent and
  the tests, step by step, from the specification in [docs/SPEC.md](docs/SPEC.md).
- **Human role**: I chose the project, made every design decision, reviewed
  and ran each step, created the accounts, handled all private keys myself
  (never shared with the AI), and recorded the demo video with my own voice.

## AI inside the product

WardFi's agent calls the Anthropic API (Claude) at runtime to **choose and
explain** a rescue action among options computed by deterministic code.
The prompt is in [prompts/](prompts/). If the model fails or times out, a
deterministic fallback rule decides.

## Prompts and specs

- Specification given to the assistant: [docs/SPEC.md](docs/SPEC.md)
- Main prompts used during development: [prompts/DEV_PROMPTS.md](prompts/DEV_PROMPTS.md)
