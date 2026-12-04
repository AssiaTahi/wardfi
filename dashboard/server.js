// WardFi dashboard: http://localhost:8787
// Serves docs/index.html (the same page GitHub Pages publishes) and /api/state (chain state + agent/liquidator logs + HCS feed).
const http = require("http");
const fs = require("fs");
const path = require("path");
const { ROOT, contracts, provider, ethers } = require("../agent/config");
const { readState } = require("../agent/state");

const PORT = Number(process.env.DASHBOARD_PORT || 8787);
const MIRROR = "https://testnet.mirrornode.hedera.com/api/v1";

const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, "state", f), "utf8"));
  } catch {
    return null;
  }
};
// Re-read deployments each time so a demo reset is picked up without restart
const deployments = () => JSON.parse(fs.readFileSync(path.join(ROOT, "deployments", "hedera.json"), "utf8"));

async function hcsFeed(topic) {
  if (!topic) return [];
  try {
    const r = await fetch(`${MIRROR}/topics/${topic}/messages?order=desc&limit=12`);
    const j = await r.json();
    return (j.messages || []).map((m) => {
      let body = null;
      try {
        body = JSON.parse(Buffer.from(m.message, "base64").toString("utf8"));
      } catch {}
      return { seq: m.sequence_number, ts: Number(m.consensus_timestamp) * 1000, body };
    });
  } catch {
    return [];
  }
}

let hbarUsd = { at: 0, v: null };
async function hbarPrice() {
  if (Date.now() - hbarUsd.at < 60000) return hbarUsd.v;
  try {
    const r = await fetch("https://api.coinbase.com/v2/prices/HBAR-USD/spot");
    hbarUsd = { at: Date.now(), v: Number((await r.json()).data.amount) };
  } catch {}
  return hbarUsd.v;
}

let cache = { at: 0, data: null };
async function state() {
  if (Date.now() - cache.at < 2500 && cache.data) return cache.data;
  const dep = deployments();
  const c = contracts();
  const vault = new ethers.Contract(dep.contracts.vault, c.vault.interface, provider);
  const naked = new ethers.Contract(dep.contracts.unprotectedVault, c.vault.interface, provider);
  const [p, u, feed, hbar] = await Promise.all([readState(c, vault), readState(c, naked), hcsFeed(dep.hcsTopicId), hbarPrice()]);
  const strip = (s) => ({ ...s, raw: undefined, hf: Number.isFinite(s.hf) ? s.hf : null });
  const agent = readJson("agent.json");
  const liq = readJson("liquidator.json");
  const lastHeartbeat = feed.find((m) => m.body && m.body.type === "heartbeat");
  cache = {
    at: Date.now(),
    data: {
      now: Date.now(),
      contracts: dep.contracts,
      topic: dep.hcsTopicId,
      protected: strip(p),
      unprotected: strip(u),
      // only show the agent's log if it is guarding the current vault (after a demo reset)
      agent:
        agent && agent.state && agent.state.vault && agent.state.vault.toLowerCase() === dep.contracts.vault.toLowerCase()
          ? { updatedAt: agent.updatedAt, model: agent.model, hbar: agent.agentHbar, decisions: agent.decisions || [] }
          : null,
      liquidations: ((liq && liq.events) || []).filter((e) =>
        [dep.contracts.vault, dep.contracts.unprotectedVault].map((a) => a.toLowerCase()).includes(String(e.vault).toLowerCase())
      ),
      hcs: feed,
      lastHeartbeatTs: lastHeartbeat ? lastHeartbeat.ts : null,
      hbarUsd: hbar,
      erc8004: dep.erc8004 || null,
    },
  };
  return cache.data;
}

http
  .createServer(async (req, res) => {
    try {
      if (req.url.startsWith("/api/state")) {
        const data = await state();
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        return res.end(JSON.stringify(data));
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(fs.readFileSync(path.join(ROOT, "docs", "index.html")));
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: e.shortMessage || e.message }));
    }
  })
  .listen(PORT, () => console.log(`WardFi dashboard → http://localhost:${PORT}`));
