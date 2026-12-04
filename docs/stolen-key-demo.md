# Stolen agent key — live on Hedera testnet

Run: 2026-12-04T10:58:32.054Z · vault `0x68e8B317f1684396fd1381853b1d07DEB2659828` · attacker = agent key `0xE3D9F202D0dc811628Ba7923721Ed1fAa56D4421`

Every attack below was **sent on-chain** and **refused by the Policy Vault**. Click a link: HashScan shows `CONTRACT_REVERT_EXECUTED` and the reason.

| Attack with the stolen agent key | Result | Reason (from the contract) | Proof |
|---|---|---|---|
| withdraw the rescue budget to the attacker | ❌ refused | `not owner` | [tx](https://hashscan.io/testnet/transaction/0xe9f95393c15fb0c1b7d00a1e205cf1d5a3bb8702d4b9a9e8f75664343e160a60) |
| withdraw the collateral | ❌ refused | `not owner` | [tx](https://hashscan.io/testnet/transaction/0xfee28c0a74346b9bdfba7eeb2d47407c97a56d6a42891122d492db75db79f5f4) |
| borrow more against the position | ❌ refused | `not owner` | [tx](https://hashscan.io/testnet/transaction/0xa54af5542d87cb6b1b080df77a25f6b29dcd0da64d49eccd9cc2bd904efe7716) |
| replace the agent with the attacker's address | ❌ refused | `not owner` | [tx](https://hashscan.io/testnet/transaction/0x9f35577d1b9fa36948d573f33c5aed0a4861bef83fa3588668666c08f958cb97) |
| unpause / change settings | ❌ refused | `not owner` | [tx](https://hashscan.io/testnet/transaction/0x66edf299c8622b7b54616e1823556d26e2665ab8d9d8124c6c46d16c72261814) |
| dump the collateral while the position is safe (forced loss sale) | ❌ refused | `not emergency` | [tx](https://hashscan.io/testnet/transaction/0xa03b3c4f1b8c9237d58aea62e3e00140e90dd46f3ccd14e9c5b7aca9d036da79) |
| call the swap callback directly to route funds | ❌ refused | `unauthorized` | [tx](https://hashscan.io/testnet/transaction/0x586a63bb6b2b0943ecd053ef6a6726d2bb80af09c37e2ddda4ba095179cab070) |

**The only thing the key can do:**

| Action | Result | Effect | Proof |
|---|---|---|---|
| legitimate rescue with the same key: repay from budget (HF 1.120) | ✅ succeeded | HF 1.120 → 1.400; budget 250.1392 → 83.379734 USDC, spent on the owner's own debt | [tx](https://hashscan.io/testnet/transaction/0xfe2912e5fa8935caebc602b0483f2fb2ef88a8840b5a7f745b5633998732d29c) |

Budget before the attacks and after them (before the rescue): unchanged. No asset ever left the vault to another address.
