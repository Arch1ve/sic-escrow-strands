import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertSafeChain,
  createSicStrandsTools,
  parseUsdcAmount,
  redactSecrets,
} from "../src/index.js";

const DUMMY_CONFIG = {
  rpcUrl: "http://127.0.0.1:18545",
  escrow: "0x0000000000000000000000000000000000000001" as const,
  usdc: "0x0000000000000000000000000000000000000002" as const,
};

describe("parseUsdcAmount", () => {
  it("parses whole and fractional USDC strings into 6-decimal base units", () => {
    assert.equal(parseUsdcAmount("10"), 10_000_000n);
    assert.equal(parseUsdcAmount("1.5"), 1_500_000n);
    assert.equal(parseUsdcAmount("0.000001"), 1n);
    assert.equal(parseUsdcAmount("25.123456"), 25_123_456n);
  });

  it("rejects zero, negative, or over-precision amounts", () => {
    assert.throws(() => parseUsdcAmount("0"));
    assert.throws(() => parseUsdcAmount("-5"));
    assert.throws(() => parseUsdcAmount("1.1234567"));
    assert.throws(() => parseUsdcAmount("abc"));
  });
});

describe("assertSafeChain", () => {
  it("allows local Anvil and Base Sepolia by default", () => {
    assert.doesNotThrow(() => assertSafeChain(31337));
    assert.doesNotThrow(() => assertSafeChain(1337));
    assert.doesNotThrow(() => assertSafeChain(84532));
  });

  it("refuses Base mainnet (8453) unless allowMainnet is true", () => {
    assert.throws(() => assertSafeChain(8453, false), /SIC_MAINNET=true/);
    assert.doesNotThrow(() => assertSafeChain(8453, true));
  });

  it("refuses unsupported chains such as Ethereum mainnet (1)", () => {
    assert.throws(() => assertSafeChain(1, true), /Unsupported chain id/);
  });
});

describe("redactSecrets", () => {
  it("scrubs private keys with or without 0x prefix", () => {
    const fakeKey = "0x111122223333444455556666777788889999aaaabbbbccccddddeeeeffff0000";
    const bare = fakeKey.slice(2);
    const cleaned = redactSecrets(`failed signing with ${fakeKey} and ${bare}`, [fakeKey]);
    assert.equal(cleaned.includes(bare), false);
    assert.equal(cleaned, "failed signing with [redacted] and [redacted]");
  });
});

describe("createSicStrandsTools safety defaults", () => {
  it("registers all 11 expected Strands tools", () => {
    const tools = createSicStrandsTools(DUMMY_CONFIG);
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "sic_accept_task",
      "sic_balance",
      "sic_claim_task",
      "sic_finalize_task",
      "sic_get_config",
      "sic_list_tasks",
      "sic_post_task",
      "sic_quote",
      "sic_read_task",
      "sic_refund_task",
      "sic_submit_result",
    ]);
  });

  it("blocks all write tools in default read-only / dry-run mode", async () => {
    const tools = createSicStrandsTools(DUMMY_CONFIG);
    const byName = new Map(tools.map((t) => [t.name, t]));

    const postRes = await byName.get("sic_post_task")!.invoke({
      amountUsdc: "10",
      deadlineSecondsFromNow: 3600,
      spec: "Test task",
    });
    assert.equal(postRes.ok, false);
    assert.equal(postRes.dryRun, true);
    assert.equal(postRes.action, "sic_post_task");

    const claimRes = await byName.get("sic_claim_task")!.invoke({ taskId: "1" });
    assert.equal(claimRes.ok, false);
    assert.equal(claimRes.dryRun, true);

    const submitRes = await byName.get("sic_submit_result")!.invoke({
      taskId: "1",
      result: "Done",
    });
    assert.equal(submitRes.ok, false);
    assert.equal(submitRes.dryRun, true);

    const acceptRes = await byName.get("sic_accept_task")!.invoke({ taskId: "1" });
    assert.equal(acceptRes.ok, false);
    assert.equal(acceptRes.dryRun, true);
  });
});
