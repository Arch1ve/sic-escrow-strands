/**
 * Two-agent AWS Strands Agents SDK + SIC Escrow end-to-end demo.
 *
 * Usage:
 *   npm run demo                               # Safe dry-run (default; sends no transactions)
 *   npm run demo:anvil                         # Starts local Anvil, deploys MockUSDC + SICEscrow, settles 10 USDC
 *   tsx examples/two-agent-demo.ts --execute   # Runs against an existing RPC / deployment
 */
import path from "node:path";
import { createPublicClient, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  assertSafeChain,
  createSicMcpClient,
  createSicStrandsTools,
  envFlag,
  type SicStrandsConfig,
} from "../src/index.js";

// Well-known public Foundry Anvil development keys (chain 31337 only, zero real value).
// Account #3 (Poster) and Account #2 (Worker) are distinct from DeployLocal feeRecipient (Account #1).
const ANVIL_POSTER_KEY =
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6"; // Account #3
const ANVIL_WORKER_KEY =
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a"; // Account #2

function toolMap(tools: ReturnType<typeof createSicStrandsTools>) {
  return new Map(tools.map((t) => [t.name, t]));
}

async function runDryRun() {
  console.log("=== SIC x AWS Strands Agents Demo (DRY-RUN) ===");
  const dummyConfig: SicStrandsConfig = {
    rpcUrl: process.env.SIC_RPC_URL ?? "http://127.0.0.1:18545",
    escrow: (process.env.SIC_ESCROW_ADDRESS as Address) ?? "0x0000000000000000000000000000000000000001",
    usdc: (process.env.SIC_USDC_ADDRESS as Address) ?? "0x0000000000000000000000000000000000000002",
    allowWrites: false,
    allowMainnet: false,
  };

  const tools = createSicStrandsTools(dummyConfig);
  const byName = toolMap(tools);

  console.log("Registered " + tools.length + " Strands tools:", tools.map((t) => t.name).join(", "));

  const refusal = await byName.get("sic_post_task")!.invoke({
    amountUsdc: "10",
    deadlineSecondsFromNow: 3600,
    spec: "Summarize SIC escrow settlement invariants in two sentences.",
  });
  console.log("Write guard check (expected dryRun refusal):", JSON.stringify(refusal, null, 2));

  try {
    assertSafeChain(8453, false);
  } catch (err) {
    console.log("Mainnet guard check (expected refusal):", (err as Error).message);
  }

  console.log("\nDry-run complete. No transactions were signed or broadcast.");
  console.log("To run the full local Anvil settlement demo: npm run demo:anvil");
}

async function runExecute() {
  const rpcUrl = process.env.SIC_RPC_URL?.trim() || "http://127.0.0.1:18545";
  const escrow = process.env.SIC_ESCROW_ADDRESS?.trim() as Address | undefined;
  const usdc = process.env.SIC_USDC_ADDRESS?.trim() as Address | undefined;
  const allowMainnet = envFlag("SIC_MAINNET");

  if (!escrow || !usdc) {
    throw new Error("Missing SIC_ESCROW_ADDRESS or SIC_USDC_ADDRESS. Use npm run demo:anvil for local setup.");
  }

  const publicClient = createPublicClient({ transport: http(rpcUrl) });
  const chainId = await publicClient.getChainId();
  assertSafeChain(chainId, allowMainnet);

  const isLocal = chainId === 31337 || chainId === 1337;
  const posterKey = process.env.SIC_POSTER_PRIVATE_KEY?.trim() || (isLocal ? ANVIL_POSTER_KEY : "");
  const workerKey = process.env.SIC_WORKER_PRIVATE_KEY?.trim() || (isLocal ? ANVIL_WORKER_KEY : "");
  if (!posterKey || !workerKey) {
    throw new Error("Provide SIC_POSTER_PRIVATE_KEY and SIC_WORKER_PRIVATE_KEY when running outside local Anvil.");
  }

  const posterAddress = privateKeyToAccount(posterKey as `0x${string}`).address;
  const workerAddress = privateKeyToAccount(workerKey as `0x${string}`).address;

  console.log("=== SIC x AWS Strands Agents Demo (LIVE LOCAL ANVIL) ===");
  console.log("RPC:          " + rpcUrl + " (chainId=" + chainId + ")");
  console.log("SICEscrow:    " + escrow);
  console.log("MockUSDC:     " + usdc);
  console.log("Poster Agent: " + posterAddress);
  console.log("Worker Agent: " + workerAddress);

  const posterTools = toolMap(
    createSicStrandsTools({ rpcUrl, escrow, usdc, privateKey: posterKey, allowWrites: true, allowMainnet }),
  );
  const workerTools = toolMap(
    createSicStrandsTools({ rpcUrl, escrow, usdc, privateKey: workerKey, allowWrites: true, allowMainnet }),
  );

  const cfg = await posterTools.get("sic_get_config")!.invoke({});
  console.log("\n[1/7] PosterAgent -> sic_get_config: version=" + cfg.version + ", feeBps=" + cfg.feeBps + ", feeRecipient=" + cfg.feeRecipient);

  const quote = await posterTools.get("sic_quote")!.invoke({ amountUsdc: "10" });
  console.log("[2/7] PosterAgent -> sic_quote(10 USDC): workerNet=" + quote.workerNetUsdc + " USDC, fee=" + quote.feeUsdc + " USDC");

  const posterBefore = await posterTools.get("sic_balance")!.invoke({ account: posterAddress });
  const workerBefore = await workerTools.get("sic_balance")!.invoke({ account: workerAddress });
  const feeBefore = await posterTools.get("sic_balance")!.invoke({ account: cfg.feeRecipient });
  console.log("      Initial balances: Poster=" + posterBefore.balanceUsdc + " USDC | Worker=" + workerBefore.balanceUsdc + " USDC | FeeRecipient=" + feeBefore.balanceUsdc + " USDC");

  const spec = "Summarize the SIC escrow lifecycle in one concise sentence for agent builders.";
  const posted = await posterTools.get("sic_post_task")!.invoke({
    amountUsdc: "10",
    deadlineSecondsFromNow: 3600,
    spec,
  });
  if (!posted.ok) throw new Error("post_task failed: " + JSON.stringify(posted));
  console.log("[3/7] PosterAgent -> sic_post_task: taskId=" + posted.taskId + ", tx=" + posted.txHash);

  const openTasks = await workerTools.get("sic_list_tasks")!.invoke({ status: "Open" });
  console.log("[4/7] WorkerAgent -> sic_list_tasks(Open): found " + openTasks.count + " open task(s)");

  const claimed = await workerTools.get("sic_claim_task")!.invoke({ taskId: posted.taskId });
  if (!claimed.ok) throw new Error("claim_task failed: " + JSON.stringify(claimed));
  console.log("      WorkerAgent -> sic_claim_task(taskId=" + posted.taskId + "): tx=" + claimed.txHash);

  const deliverable =
    "SIC locks USDC on-chain when a poster creates a task, lets a worker claim and submit a hashed deliverable, and releases 99.5% to the worker (0.50% fee) upon acceptance or finalization.";
  const submitted = await workerTools.get("sic_submit_result")!.invoke({
    taskId: posted.taskId,
    result: deliverable,
  });
  if (!submitted.ok) throw new Error("submit_result failed: " + JSON.stringify(submitted));
  console.log("[5/7] WorkerAgent -> sic_submit_result(taskId=" + posted.taskId + "): resultHash=" + submitted.resultHash + ", tx=" + submitted.txHash);

  const accepted = await posterTools.get("sic_accept_task")!.invoke({ taskId: posted.taskId });
  if (!accepted.ok) throw new Error("accept_task failed: " + JSON.stringify(accepted));
  console.log("[6/7] PosterAgent -> sic_accept_task(taskId=" + posted.taskId + "): tx=" + accepted.txHash);

  const posterAfter = await posterTools.get("sic_balance")!.invoke({ account: posterAddress });
  const workerAfter = await workerTools.get("sic_balance")!.invoke({ account: workerAddress });
  const feeAfter = await posterTools.get("sic_balance")!.invoke({ account: cfg.feeRecipient });
  console.log("      Settled balances: Poster=" + posterAfter.balanceUsdc + " USDC | Worker=" + workerAfter.balanceUsdc + " USDC | FeeRecipient=" + feeAfter.balanceUsdc + " USDC");

  const localBin = path.resolve("node_modules/.bin/sic-escrow-mcp");
  const mcpClient = await createSicMcpClient(
    { rpcUrl, escrow, usdc, allowWrites: false, allowMainnet },
    { command: localBin, args: [] },
  );
  try {
    const mcpTools = await mcpClient.listTools();
    const readTool = mcpTools.find((t) => t.name === "sic_read_task");
    if (!readTool) throw new Error("sic_read_task not exposed by sic-escrow-mcp");
    const mcpTask = await mcpClient.callTool(readTool, { taskId: String(posted.taskId) });
    if ((mcpTask as { isError?: boolean })?.isError) throw new Error("MCP sic_read_task failed: " + JSON.stringify(mcpTask));
    console.log("[7/7] Strands McpClient -> sic-escrow-mcp (stdio): discovered " + mcpTools.length + " tools; read task #" + posted.taskId + " via MCP:");
    const summary = typeof mcpTask === "string" ? mcpTask : JSON.stringify(mcpTask);
    console.log("     ", summary.replace(/\s+/g, " ").slice(0, 260));
  } finally {
    await mcpClient.disconnect();
  }

  console.log("\nEnd-to-end two-agent settlement verified cleanly on local Anvil!");
}

const shouldExecute = process.argv.includes("--execute") || envFlag("SIC_DEMO_EXECUTE");
if (shouldExecute) {
  runExecute().catch((err) => {
    console.error("Demo failed:", err);
    process.exit(1);
  });
} else {
  runDryRun().catch((err) => {
    console.error("Dry-run failed:", err);
    process.exit(1);
  });
}
