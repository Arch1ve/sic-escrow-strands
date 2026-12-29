import { McpClient } from "@strands-agents/sdk";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { SicStrandsConfig } from "./config.js";

export interface SicMcpOptions {
  /**
   * Command used to launch sic-escrow-mcp.
   * By default, runs the installed sic-escrow-mcp server with Node.js.
   * This respects the project's locked dependencies and patched Zod version.
   * Set a custom command and args to run another server.
   */
  command?: string;
  args?: string[];
  prefix?: string;
}

/**
 * Builds an AWS Strands `McpClient` connected over stdio to the installed
 * `sic-escrow-mcp` server (or a custom command), ready to pass directly into `new Agent({ tools: [client] })`.
 *
 * Safe by default: sets `SIC_MCP_ALLOW_WRITES=false` and `SIC_MAINNET=false` unless
 * explicitly enabled in `config`.
 */
export async function createSicMcpClient(
  config: SicStrandsConfig,
  options: SicMcpOptions = {},
): Promise<McpClient> {
  const env: Record<string, string> = {
    SIC_RPC_URL: config.rpcUrl,
    SIC_ESCROW_ADDRESS: config.escrow,
    SIC_USDC_ADDRESS: config.usdc,
    SIC_MCP_ALLOW_WRITES: config.allowWrites === true ? "true" : "false",
    SIC_MAINNET: config.allowMainnet === true ? "true" : "false",
  };
  if (config.privateKey) {
    env.SIC_PRIVATE_KEY = config.privateKey;
  }

  let command: string;
  let args: string[];
  if (options.command) {
    command = options.command;
    args = options.args ?? [];
  } else if (options.args) {
    // Preserve the existing behavior for callers that supply only npx arguments.
    command = "npx";
    args = options.args;
  } else {
    const require = createRequire(import.meta.url);
    const pkgPath = require.resolve("sic-escrow-mcp/package.json");
    const pkg = require(pkgPath) as { bin: { "sic-escrow-mcp": string } };
    command = process.execPath;
    args = [join(dirname(pkgPath), pkg.bin["sic-escrow-mcp"])];
  }

  const clients = await McpClient.loadServers({
    "sic-escrow": {
      command,
      args,
      env,
      ...(options.prefix ? { prefix: options.prefix } : {}),
    },
  });

  if (clients.length === 0) {
    throw new Error("Failed to initialize Strands McpClient for sic-escrow-mcp.");
  }
  return clients[0];
}
