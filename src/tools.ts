import { tool, type InvokableTool } from "@strands-agents/sdk";
import {
  asAddress,
  createSicClient,
  createSicReader,
  formatUnitsExact,
  hashPayload,
  type SicClient,
  type SicReader,
  type TaskView,
} from "sic-escrow-mcp";
import { z } from "zod";
import {
  assertSafeChain,
  parseUsdcAmount,
  redactSecrets,
  USDC_DECIMALS,
  type SicStrandsConfig,
} from "./config.js";

function serializeTask(task: TaskView) {
  return {
    id: task.id.toString(),
    poster: task.poster,
    worker: task.worker,
    amountBaseUnits: task.amount.toString(),
    amountUsdc: formatUnitsExact(task.amount, USDC_DECIMALS),
    deadline: task.deadline.toString(),
    postedAt: task.postedAt.toString(),
    submittedAt: task.submittedAt.toString(),
    feeBpsSnapshot: task.feeBpsSnapshot,
    status: task.status,
    statusName: task.statusName,
    specHash: task.specHash,
    resultHash: task.resultHash,
    disputeReasonHash: task.disputeReasonHash,
  };
}

function dryRunRefusal(action: string, params: Record<string, unknown>) {
  return {
    ok: false,
    dryRun: true,
    action,
    message:
      "Write actions are disabled by default (safe read-only / dry-run mode). Set allowWrites: true (or SIC_ALLOW_WRITES=true) and provide a privateKey to execute on-chain writes.",
    plannedParams: params,
  };
}

function formatError(err: unknown, secrets: Array<string | undefined>): string {
  const msg = err instanceof Error ? err.message : String(err);
  return redactSecrets(msg, secrets);
}

/**
 * Creates typed AWS Strands Agents SDK tools backed by the official `sic-escrow-mcp` SDK.
 *
 * Safety defaults:
 * - Read-only by default (`allowWrites` defaults to `false`). Calling any write tool returns
 *   a structured dry-run refusal instead of signing or broadcasting a transaction.
 * - Refuses Base mainnet (chain id 8453) unless `allowMainnet: true` (or `SIC_MAINNET=true`).
 * - Redacts configured private keys from any error output.
 */
export function createSicStrandsTools(config: SicStrandsConfig): InvokableTool<any, any>[] {
  const allowWrites = config.allowWrites === true;
  const allowMainnet = config.allowMainnet === true;
  const secrets = [config.privateKey, process.env.SIC_PRIVATE_KEY, process.env.PRIVATE_KEY];

  let readerPromise: Promise<SicReader> | null = null;
  let clientPromise: Promise<SicClient> | null = null;

  async function getReader(): Promise<SicReader> {
    if (!readerPromise) {
      readerPromise = (async () => {
        const reader = await createSicReader({
          rpcUrl: config.rpcUrl,
          escrow: config.escrow,
          usdc: config.usdc,
        });
        assertSafeChain(reader.chainId, allowMainnet);
        return reader;
      })();
    }
    return readerPromise;
  }

  async function getClient(): Promise<SicClient> {
    if (!config.privateKey) {
      throw new Error("A privateKey is required in SicStrandsConfig to execute write actions.");
    }
    if (!clientPromise) {
      clientPromise = (async () => {
        const client = await createSicClient({
          rpcUrl: config.rpcUrl,
          escrow: config.escrow,
          usdc: config.usdc,
          privateKey: config.privateKey!,
        });
        assertSafeChain(client.chainId, allowMainnet);
        return client;
      })();
    }
    return clientPromise;
  }

  const sicGetConfig = tool({
    name: "sic_get_config",
    description:
      "Read the SIC escrow contract configuration, including chainId, feeBps, caps, reviewWindow, pause state, and totalEscrowed.",
    inputSchema: z.object({}),
    callback: async () => {
      try {
        const reader = await getReader();
        const cfg = await reader.readConfig();
        return {
          ok: true,
          chainId: cfg.chainId,
          version: cfg.version,
          escrow: cfg.escrow,
          usdc: cfg.usdc,
          feeRecipient: cfg.feeRecipient,
          arbiter: cfg.arbiter,
          feeBps: cfg.feeBps,
          maxFeeBps: cfg.maxFeeBps,
          reviewWindowSeconds: cfg.reviewWindow.toString(),
          newTasksPaused: cfg.newTasksPaused,
          nextTaskId: cfg.nextTaskId.toString(),
          totalEscrowedUsdc: formatUnitsExact(cfg.totalEscrowed, USDC_DECIMALS),
          maxTaskAmountUsdc: formatUnitsExact(cfg.maxTaskAmount, USDC_DECIMALS),
          maxTotalEscrowedUsdc: formatUnitsExact(cfg.maxTotalEscrowed, USDC_DECIMALS),
          mainnetEnabled: cfg.mainnetEnabled,
        };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  const sicQuote = tool({
    name: "sic_quote",
    description: "Quote the SIC protocol fee and net worker payout for a given USDC task amount.",
    inputSchema: z.object({
      amountUsdc: z.string().describe('Decimal USDC amount, e.g. "10" or "25.50"'),
    }),
    callback: async ({ amountUsdc }) => {
      try {
        const amount = parseUsdcAmount(amountUsdc);
        const reader = await getReader();
        const { fee, workerNet } = await reader.quoteFee(amount);
        return {
          ok: true,
          amountUsdc: formatUnitsExact(amount, USDC_DECIMALS),
          feeUsdc: formatUnitsExact(fee, USDC_DECIMALS),
          workerNetUsdc: formatUnitsExact(workerNet, USDC_DECIMALS),
          amountBaseUnits: amount.toString(),
          feeBaseUnits: fee.toString(),
          workerNetBaseUnits: workerNet.toString(),
        };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  const sicListTasks = tool({
    name: "sic_list_tasks",
    description: "List tasks on the SIC escrow contract, optionally filtered by status name (e.g. Open, Assigned, Submitted, Accepted).",
    inputSchema: z.object({
      status: z.string().optional().describe("Optional status name filter such as Open, Assigned, Submitted, Accepted"),
    }),
    callback: async ({ status }) => {
      try {
        const reader = await getReader();
        const tasks = await reader.listTasks();
        const filtered = status
          ? tasks.filter((t) => t.statusName.toLowerCase() === status.trim().toLowerCase())
          : tasks;
        return {
          ok: true,
          count: filtered.length,
          tasks: filtered.map(serializeTask),
        };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  const sicReadTask = tool({
    name: "sic_read_task",
    description: "Read a single SIC escrow task by its numeric taskId.",
    inputSchema: z.object({
      taskId: z.string().describe("Numeric task ID, e.g. '1'"),
    }),
    callback: async ({ taskId }) => {
      try {
        const id = BigInt(taskId);
        const reader = await getReader();
        const task = await reader.readTask(id);
        return { ok: true, task: serializeTask(task) };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  const sicBalance = tool({
    name: "sic_balance",
    description: "Read the USDC balance and escrow allowance for a wallet address.",
    inputSchema: z.object({
      account: z.string().describe("EVM address (0x...) to check"),
    }),
    callback: async ({ account }) => {
      try {
        const address = asAddress(account, "account");
        const reader = await getReader();
        const [balance, allowance] = await Promise.all([
          reader.balanceOf(address),
          reader.allowanceOf(address),
        ]);
        return {
          ok: true,
          account: address,
          balanceUsdc: formatUnitsExact(balance, USDC_DECIMALS),
          balanceBaseUnits: balance.toString(),
          allowanceUsdc: formatUnitsExact(allowance, USDC_DECIMALS),
          allowanceBaseUnits: allowance.toString(),
        };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  const sicPostTask = tool({
    name: "sic_post_task",
    description:
      "Post a new USDC-funded task to SIC escrow (or post and directly assign to a worker if worker address is provided). Requires allowWrites: true.",
    inputSchema: z.object({
      amountUsdc: z.string().describe('Decimal USDC amount to lock in escrow, e.g. "10"'),
      deadlineSecondsFromNow: z.number().int().positive().describe("Deadline offset in seconds from now, e.g. 3600"),
      spec: z.string().min(1).describe("Task specification text (hashed with keccak256 on-chain)"),
      worker: z.string().optional().describe("Optional worker EVM address for direct postAndAssign"),
    }),
    callback: async ({ amountUsdc, deadlineSecondsFromNow, spec, worker }) => {
      if (!allowWrites) {
        return dryRunRefusal("sic_post_task", { amountUsdc, deadlineSecondsFromNow, specHash: hashPayload(spec), worker });
      }
      try {
        const amount = parseUsdcAmount(amountUsdc);
        const deadline = BigInt(Math.floor(Date.now() / 1000) + deadlineSecondsFromNow);
        const client = await getClient();
        const result = worker
          ? await client.postAndAssign(amount, deadline, spec, asAddress(worker, "worker"))
          : await client.postTask(amount, deadline, spec);
        return {
          ok: true,
          action: worker ? "postAndAssign" : "postTask",
          taskId: result.taskId.toString(),
          txHash: result.hash,
          poster: client.account,
          worker: worker ? asAddress(worker, "worker") : null,
          amountUsdc: formatUnitsExact(amount, USDC_DECIMALS),
          deadline: deadline.toString(),
          specHash: hashPayload(spec),
        };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  const sicClaimTask = tool({
    name: "sic_claim_task",
    description: "Claim an open SIC escrow task as the worker account. Requires allowWrites: true.",
    inputSchema: z.object({
      taskId: z.string().describe("Numeric task ID to claim"),
    }),
    callback: async ({ taskId }) => {
      if (!allowWrites) {
        return dryRunRefusal("sic_claim_task", { taskId });
      }
      try {
        const client = await getClient();
        const result = await client.claimTask(BigInt(taskId));
        return { ok: true, action: "claimTask", taskId, worker: client.account, txHash: result.hash };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  const sicSubmitResult = tool({
    name: "sic_submit_result",
    description: "Submit a completed task result payload (hashed with keccak256 on-chain). Requires allowWrites: true.",
    inputSchema: z.object({
      taskId: z.string().describe("Numeric task ID"),
      result: z.string().min(1).describe("Deliverable text or URI payload to hash and submit"),
    }),
    callback: async ({ taskId, result }) => {
      if (!allowWrites) {
        return dryRunRefusal("sic_submit_result", { taskId, resultHash: hashPayload(result) });
      }
      try {
        const client = await getClient();
        const tx = await client.submitResult(BigInt(taskId), result);
        return {
          ok: true,
          action: "submitResult",
          taskId,
          worker: client.account,
          resultHash: hashPayload(result),
          txHash: tx.hash,
        };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  const sicAcceptTask = tool({
    name: "sic_accept_task",
    description: "Accept a submitted result as poster and release escrowed USDC (minus 0.50% fee) to the worker. Requires allowWrites: true.",
    inputSchema: z.object({
      taskId: z.string().describe("Numeric task ID to accept"),
    }),
    callback: async ({ taskId }) => {
      if (!allowWrites) {
        return dryRunRefusal("sic_accept_task", { taskId });
      }
      try {
        const client = await getClient();
        const tx = await client.acceptTask(BigInt(taskId));
        return { ok: true, action: "acceptTask", taskId, poster: client.account, txHash: tx.hash };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  const sicRefundTask = tool({
    name: "sic_refund_task",
    description: "Refund an expired Open or Assigned task back to the poster. Requires allowWrites: true.",
    inputSchema: z.object({
      taskId: z.string().describe("Numeric task ID to refund"),
    }),
    callback: async ({ taskId }) => {
      if (!allowWrites) {
        return dryRunRefusal("sic_refund_task", { taskId });
      }
      try {
        const client = await getClient();
        const tx = await client.refundTask(BigInt(taskId));
        return { ok: true, action: "refundTask", taskId, caller: client.account, txHash: tx.hash };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  const sicFinalizeTask = tool({
    name: "sic_finalize_task",
    description: "Finalize an undisputed Submitted task after the review window expires so the worker gets paid. Requires allowWrites: true.",
    inputSchema: z.object({
      taskId: z.string().describe("Numeric task ID to finalize"),
    }),
    callback: async ({ taskId }) => {
      if (!allowWrites) {
        return dryRunRefusal("sic_finalize_task", { taskId });
      }
      try {
        const client = await getClient();
        const tx = await client.finalizeTask(BigInt(taskId));
        return { ok: true, action: "finalizeTask", taskId, caller: client.account, txHash: tx.hash };
      } catch (err) {
        return { ok: false, error: formatError(err, secrets) };
      }
    },
  });

  return [
    sicGetConfig,
    sicQuote,
    sicListTasks,
    sicReadTask,
    sicBalance,
    sicPostTask,
    sicClaimTask,
    sicSubmitResult,
    sicAcceptTask,
    sicRefundTask,
    sicFinalizeTask,
  ];
}
