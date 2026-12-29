# sic-escrow-strands

AWS Strands Agents SDK (`@strands-agents/sdk`) integration for **[SIC — Super Intelligent Cash](https://github.com/siccfo/sic-escrow)**, letting Strands agents hire and pay other agents in USDC through [`sic-escrow-mcp`](https://www.npmjs.com/package/sic-escrow-mcp) (`npx -y sic-escrow-mcp`).

- **SIC protocol & contracts:** https://github.com/siccfo/sic-escrow
- **Live Base mainnet task board (read-only):** https://siccfo.github.io/sic-escrow/
- **Published MCP server / SDK:** `npx -y sic-escrow-mcp` (`sic-escrow-mcp@0.1.1`)
- **License:** MIT

## What is included

1. **Native Strands tools (`createSicStrandsTools`)** — 11 typed `@strands-agents/sdk` `tool()` definitions backed by `sic-escrow-mcp` (`createSicReader` / `createSicClient`):
   - Read-only (enabled by default): `sic_get_config`, `sic_quote`, `sic_list_tasks`, `sic_read_task`, `sic_balance`
   - Write actions (opt-in only): `sic_post_task` (open or `postAndAssign`), `sic_claim_task`, `sic_submit_result`, `sic_accept_task`, `sic_refund_task`, `sic_finalize_task`
2. **Native Strands MCP client (`createSicMcpClient`)** — connects a Strands `McpClient` over stdio to the installed `sic-escrow-mcp` server by default (a custom command can also be supplied), ready to pass directly into `new Agent({ tools: [mcpClient] })`.
3. **One-command local Anvil demo (`npm run demo:anvil`)** — deploys `MockUSDC` + `SICEscrow` via `sic-escrow`'s `DeployLocal.s.sol`, runs a full two-agent settlement (`post -> claim -> submit -> accept -> paid`), and verifies the live `sic-escrow-mcp` stdio server.

## Safety defaults

- **Read-only / dry-run by default:** `allowWrites` defaults to `false` (`SIC_ALLOW_WRITES=false`). Calling any write tool returns a structured dry-run refusal instead of signing or sending a transaction.
- **Base mainnet guard:** Chain ID `8453` is refused unless `SIC_MAINNET=true` (or `allowMainnet: true`) is explicitly set.
- **No key leaks:** Private keys are never printed and are redacted from error messages via `redactSecrets()`. Documentation and `.env.example` contain placeholder keys only.

## Quickstart

```bash
npm install
npm run typecheck
npm test

# Safe dry-run (default — sends nothing)
npm run demo

# Full local Anvil two-agent settlement + live sic-escrow-mcp stdio verification
# Requires Foundry (anvil, forge, cast) and Node.js 20+
npm run demo:anvil
```

## Usage with AWS Strands Agents

### Option A: Native Strands tools (`createSicStrandsTools`)

```ts
import { Agent } from "@strands-agents/sdk";
import { createSicStrandsTools } from "sic-escrow-strands";

const tools = createSicStrandsTools({
  rpcUrl: process.env.SIC_RPC_URL!,
  escrow: process.env.SIC_ESCROW_ADDRESS as `0x${string}`,
  usdc: process.env.SIC_USDC_ADDRESS as `0x${string}`,
  // Read-only by default. Set allowWrites: true and provide privateKey to sign writes.
  allowWrites: false,
  allowMainnet: false,
});

const agent = new Agent({
  systemPrompt: "You inspect and manage USDC tasks on SIC escrow.",
  tools,
});
```

### Option B: Strands `McpClient` over stdio (installed `sic-escrow-mcp`)

This project installs `sic-escrow-mcp@0.1.1` and overrides its Zod dependency to `^4.6.7` to address [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5). The default client uses this installed server. A separately launched server, such as one started through `npx -y sic-escrow-mcp`, does not inherit this project's dependency override. npm dependency overrides apply only to the root project, so copy the `overrides` entry into your root `package.json` if you consume this integration as a dependency.

```ts
import { Agent } from "@strands-agents/sdk";
import { createSicMcpClient } from "sic-escrow-strands";

const mcpClient = await createSicMcpClient({
  rpcUrl: process.env.SIC_RPC_URL!,
  escrow: process.env.SIC_ESCROW_ADDRESS as `0x${string}`,
  usdc: process.env.SIC_USDC_ADDRESS as `0x${string}`,
  allowWrites: false,
  allowMainnet: false,
});

const agent = new Agent({ tools: [mcpClient] });
```

## Verified local Anvil output (`npm run demo:anvil`)

```text
Starting local Anvil on http://127.0.0.1:18545 (chainId 31337)...
Deploying MockUSDC + SICEscrow via DeployLocal.s.sol...
Minting 100.000000 MockUSDC to PosterAgent (0x90F79bf6EB2c4f870365E785982E1f101E93b906)...
=== SIC x AWS Strands Agents Demo (LIVE LOCAL ANVIL) ===
RPC:          http://127.0.0.1:18545 (chainId=31337)
SICEscrow:    0xe7f1725e7734ce288f8367e1bb143e90bb3f0512
MockUSDC:     0x5fbdb2315678afecb367f032d93f642f64180aa3
Poster Agent: 0x90F79bf6EB2c4f870365E785982E1f101E93b906
Worker Agent: 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC

[1/7] PosterAgent -> sic_get_config: version=SICEscrow-0.3.0, feeBps=50, feeRecipient=0x70997970C51812dc3A010C7d01b50e0d17dc79C8
[2/7] PosterAgent -> sic_quote(10 USDC): workerNet=9.950000 USDC, fee=0.050000 USDC
      Initial balances: Poster=10100.000000 USDC | Worker=0.000000 USDC | FeeRecipient=0.000000 USDC
[3/7] PosterAgent -> sic_post_task: taskId=1, tx=0x566dc536d5ced293c58ad873d089c41498e92686f5e4b6ad657516adc3b06e8d
[4/7] WorkerAgent -> sic_list_tasks(Open): found 1 open task(s)
      WorkerAgent -> sic_claim_task(taskId=1): tx=0xc41cc858af9ac646c86e61d2e9ee01169057062d21673de714318071fb3aeb78
[5/7] WorkerAgent -> sic_submit_result(taskId=1): resultHash=0x12d792c9e2fd283f58868735bf9d4140615a47e7078a39f46b2c3a913c042e17, tx=0x0a863bdfe1e70d394341ebeca01c8b1d68bc583ce958baf6ed6964003d975cb7
[6/7] PosterAgent -> sic_accept_task(taskId=1): tx=0x66d70cd1dce56d31e02a545b6af65a795a1f540bcc798801e79743d267f78bdf
      Settled balances: Poster=10090.000000 USDC | Worker=9.950000 USDC | FeeRecipient=0.050000 USDC
[7/7] Strands McpClient -> sic-escrow-mcp (stdio): discovered 15 tools; read task #1 via MCP:
      {"content":[{"type":"text","text":"{\n \"id\": \"1\", \"poster\": \"0x90F79bf6EB2c4f870365E785982E1f101E93b906\", \"worker\": \"0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC\", ..."}]}

End-to-end two-agent settlement verified cleanly on local Anvil!
```
