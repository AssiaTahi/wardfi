// WardFi guardian agent: monitor → compute options → LLM decides → simulate → act → notify → log (HCS).
// Usage: node agent/index.js
const fs = require("fs");
const path = require("path");
const { ROOT, deployments, provider, wallet, contracts, T, ethers } = require("./config");
const { readState } = require("./state");
const { computeOptions, allowedOptions, fallbackChoice } = require("./options");
const { decide, MODEL } = require("./brain");
const { notify } = require("./notify");
const hcs = require("./hcs");

const TICK_MS = Number(process.env.AGENT_TICK_MS || 8000);
const FAST_TICK_MS = Number(process.env.AGENT_FAST_TICK_MS || 3000); // used while HF < 1.15
const COOLDOWN_S = Number(process.env.AGENT_COOLDOWN_S || 60);
const ASK_WAIT_S = Number(process.env.AGENT_ASK_WAIT_S || 600);
const HEARTBEAT_S = 60;
const TOPIC = process.env.HCS_TOPIC_ID || deployments.hcsTopicId;
// ERC-8004 identity of this agent (scripts/register-erc8004.js), stamped on every HCS message
const AGENT_ID = deployments.erc8004 ? `eip155:296:${deployments.erc8004.identityRegistry}#${deployments.erc8004.agentId}` : undefined;
const STATE_FILE = path.join(ROOT, "state", "agent.json");

const agent = wallet("AGENT_PRIVATE_KEY");
const c = contracts(agent);

const mem = {
  alertArmed: true,
  lastActionAt: 0,
  lastHeartbeat: 0,
  pendingAskUntil: 0,
  lowHbarWarned: false,
  lowBudgetWarned: false,
  initialBudget: null,
  priceHistory: [],
  decisions: [],
};

const fmt = (x, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : "∞");

function persist(s, extra = {}) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(
    STATE_FILE,
    JSON.stringify({ updatedAt: Date.now(), model: MODEL, topic: TOPIC, state: { ...s, raw: undefined }, decisions: mem.decisions.slice(-20), ...extra }, null, 2)
  );
}

// Network fee actually paid, in HBAR (the relay reports gas price in weibars, 18 decimals)
const feeHbar = (rc) => Number(ethers.formatEther(rc.gasUsed * (rc.gasPrice || rc.effectiveGasPrice || 0n)));

async function execute(choice) {
  let tx;
  if (choice.action === "repay") {
    const amt = ethers.parseUnits(choice.amount_usdc.toFixed(6), 6);
    await c.vault.rescueRepay.staticCall(amt); // simulate first
    tx = await c.vault.rescueRepay(amt, { gasLimit: 1_500_000 });
  } else if (choice.action === "deleverage") {
    const w = ethers.parseEther(choice.amount_weth.toFixed(18));
    await c.vault.rescueDeleverage.staticCall(w); // simulate first
    tx = await c.vault.rescueDeleverage(w, { gasLimit: 2_000_000 });
  } else return null;
  const rc = await tx.wait();
  // HF after the action, from the vault's own event in this receipt (a read right after the
  // tx can still hit a relay node that has not seen it yet)
  let hfAfter = null;
  for (const l of rc.logs) {
    try {
      const ev = c.vault.interface.parseLog(l);
      if (ev && (ev.name === "RescueRepay" || ev.name === "RescueDeleverage")) hfAfter = Number(ethers.formatEther(ev.args.hfAfter));
    } catch {}
  }
  return { hash: rc.hash, feeHbar: feeHbar(rc), hfAfter };
}

async function handle(s) {
  const now = Date.now() / 1000;

  // Anti-burst alerting
  if (s.hf < T.ALERT && mem.alertArmed) {
    mem.alertArmed = false;
    await notify(`⚠️ HF ${fmt(s.hf)} < ${T.ALERT} — WardFi is watching closely (ETH $${s.price}, ${s.priceMode}).`);
  } else if (s.hf > T.REARM) mem.alertArmed = true;

  if (s.hf >= T.ACT) return;
  if (s.paused) return;

  // Pool mid-update (oracle moved, pool not re-centred yet): wait one tick unless critical
  const poolPrice = s.pool.usdc / s.pool.weth;
  if (Math.abs(poolPrice / s.price - 1) > 0.03 && s.hf >= T.CRITICAL) {
    console.log(`   pool price $${poolPrice.toFixed(2)} vs oracle $${s.price} — waiting for the pool to settle`);
    return;
  }

  const emergency = s.hf < T.EMERGENCY;
  if (!emergency && now - mem.lastActionAt < COOLDOWN_S) return;

  // Waiting for the owner (budget exhausted, 1.02 ≤ HF < 1.05)
  const budgetOut = s.budget < 0.01;
  if (s.hf >= T.EMERGENCY || !budgetOut) mem.askExpired = false; // situation resolved
  if (mem.pendingAskUntil) {
    if (s.hf >= T.EMERGENCY || !budgetOut) mem.pendingAskUntil = 0; // resolved
    else if (s.hf >= T.CRITICAL && now < mem.pendingAskUntil) return; // keep waiting, keep watching
    else {
      mem.pendingAskUntil = 0; // HF < 1.02 or timeout → may deleverage now
      mem.askExpired = true;
      console.log(s.hf < T.CRITICAL ? "   HF < 1.02 overrides the wait" : "   owner did not answer in time");
    }
  }

  // Policy (code, not the model, decides which options are allowed — SPEC §3):
  // budget exhausted and 1.02 ≤ HF < 1.05 → ask the owner first, no sale yet;
  // HF < 1.02 or the wait expired → sale allowed, asking again is not.
  const { options } = computeOptions(s, mem);
  const opts = allowedOptions(s, options, mem);

  // Nothing affordable or allowed: no LLM call, log only when HF moves
  if (opts.length === 1) {
    if (Math.abs(s.hf - (mem.lastQuietHf || 0)) >= 0.02) {
      mem.lastQuietHf = s.hf;
      console.log(`   only option: ${opts[0].option_id} (no budget, sale not allowed above HF ${T.EMERGENCY})`);
      await hcs.log(TOPIC, { type: "decision", agent: AGENT_ID, t: new Date().toISOString(), hf: Number(fmt(s.hf, 4)), price: s.price, choice: opts[0].option_id, by: "rule", reason: "only allowed option" });
    }
    return;
  }

  // Critical (HF < 1.02): speed beats deliberation — act on the deterministic rule now,
  // do not wait seconds for the model while a liquidator may be one block away.
  const d = s.hf < T.CRITICAL
    ? { choice: fallbackChoice(s, opts), reason: `Critical HF ${fmt(s.hf)} < ${T.CRITICAL}: acting immediately on the deterministic rule (no time to wait for the model).`, by: "rule (critical: speed first)" }
    : await decide(s, opts, mem);
  const record = {
    t: new Date().toISOString(),
    hf: Number(fmt(s.hf, 4)),
    price: s.price,
    priceMode: s.priceMode,
    budget: Number(s.budget.toFixed(2)),
    options: opts.map((o) => ({ id: o.option_id, hf_after: o.hf_after, cost: o.cost_usd, exp_penalty: o.risk_weighted_penalty_usd, risk_score: o.risk_score })),
    choice: d.choice.option_id,
    reason: d.reason,
    by: d.by,
    ms: d.ms,
    tokens: d.usage ? { in: d.usage.input_tokens, out: d.usage.output_tokens } : undefined,
  };
  console.log(`🧠 ${d.by}: ${d.choice.option_id} — ${d.reason}`);

  try {
    if (d.choice.action === "ask_owner") {
      mem.pendingAskUntil = now + ASK_WAIT_S;
      await notify(`🙋 Budget exhausted, HF ${fmt(s.hf)}. Please top up the rescue budget. Waiting up to ${ASK_WAIT_S / 60} min — I will deleverage at once if HF < ${T.CRITICAL}.`);
    } else if (d.choice.action !== "none") {
      let tx;
      try {
        tx = await execute(d.choice);
      } catch (e) {
        // Sale refused (slippage / oversell): retry with the next lower target
        if (d.choice.action !== "deleverage") throw e;
        const { options: retry } = computeOptions({ ...s, pool: { ...s.pool, weth: s.pool.weth * 0.8, usdc: s.pool.usdc * 0.8 } }, mem);
        const next = retry.find((o) => o.action === "deleverage" && o.target_hf < d.choice.target_hf);
        if (!next) throw e;
        record.retry = next.option_id;
        tx = await execute(next);
      }
      record.tx = tx.hash;
      record.feeHbar = tx.feeHbar;
      record.action = d.choice.action;
      record.costUsd = d.choice.cost_usd || 0;
      record.amount = d.choice.amount_usdc ?? d.choice.amount_weth;
      mem.lastActionAt = now;
      const after = await readState(c, c.vault);
      if (tx.hfAfter != null) after.hf = tx.hfAfter;
      record.hfAfter = Number(fmt(after.hf, 4));
      // Explain a target miss (a decision, not a bug)
      if (after.hf < T.TARGET - 0.02) {
        const act = record.retry ? "deleverage" : d.choice.action;
        record.targetMissed = act === "deleverage"
          ? "pool too shallow: a bigger sale would cost more than the vault allows"
          : after.budget < 0.01 ? "budget exhausted" : !emergency ? "daily cap (20% of debt)" : "budget limit";
      }
      await notify(`🛡️ ${d.choice.option_id}: HF ${fmt(s.hf)} → ${fmt(after.hf)}${record.targetMissed ? ` (target ${T.TARGET} not reached: ${record.targetMissed})` : ""}. ${d.reason} https://hashscan.io/testnet/transaction/${tx.hash}`);
    }
  } catch (e) {
    record.error = (e.shortMessage || e.message || String(e)).slice(0, 200);
    console.log("❌ action failed:", record.error);
  }

  record.hcsSeq = await hcs.log(TOPIC, { type: "decision", agent: AGENT_ID, vault: deployments.contracts.vault, ...record });
  mem.decisions.push(record);
}

async function ops(s) {
  const now = Date.now() / 1000;
  if (mem.initialBudget == null) mem.initialBudget = s.budget;
  if (!mem.lowBudgetWarned && mem.initialBudget > 0 && s.budget < 0.3 * mem.initialBudget) {
    mem.lowBudgetWarned = true;
    await notify(`💰 Rescue budget below 30%: ${s.budget.toFixed(2)} USDC left.`);
  }
  const hbar = Number(ethers.formatEther(await provider.getBalance(agent.address)));
  if (!mem.lowHbarWarned && hbar < 10) {
    mem.lowHbarWarned = true;
    await notify(`⛽ Agent HBAR balance low: ${hbar.toFixed(2)} HBAR.`);
  }
  if (now - mem.lastHeartbeat >= HEARTBEAT_S) {
    mem.lastHeartbeat = now;
    // vault + model let the public dashboard (reading HCS only) show the right run and model
    await hcs.log(TOPIC, { type: "heartbeat", agent: AGENT_ID, vault: deployments.contracts.vault, model: MODEL, t: new Date().toISOString(), hf: Number(fmt(s.hf, 4)), price: s.price });
  }
  return hbar;
}

async function main() {
  console.log(`WardFi agent ${agent.address} guarding vault ${deployments.contracts.vault}`);
  console.log(`Model: ${MODEL} | HCS topic: ${TOPIC || "(none)"} | tick ${TICK_MS} ms`);
  if (AGENT_ID) console.log(`ERC-8004 identity: ${AGENT_ID}`);
  await notify(`✅ WardFi agent online — guarding vault ${deployments.contracts.vault.slice(0, 10)}…`);
  for (;;) {
    try {
      const s = await readState(c, c.vault);
      mem.lastHf = s.hf;
      mem.priceHistory.push({ t: Date.now() / 1000, price: s.price });
      mem.priceHistory = mem.priceHistory.slice(-200);
      console.log(`[${new Date().toLocaleTimeString("fr-FR")}] ${s.priceMode} ETH $${s.price} | HF ${fmt(s.hf)} | budget ${s.budget.toFixed(2)} USDC`);
      const hbar = await ops(s);
      await handle(s);
      persist(s, { agentHbar: hbar, lastHeartbeat: mem.lastHeartbeat });
    } catch (e) {
      console.log("tick error:", e.shortMessage || e.message);
    }
    await new Promise((r) => setTimeout(r, mem.lastHf != null && mem.lastHf < T.ACT ? FAST_TICK_MS : TICK_MS));
  }
}

main();
