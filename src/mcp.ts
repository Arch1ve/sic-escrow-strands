import { McpClient } from "@strands-agents/sdk";
import type { SicStrandsConfig } from "./config.js";

export interface SicMcpOptions {
  /**
   * Command used to launch sic-escrow-mcp.
   * Defaults to "npx" with args ["-y", "sic-escrow-mcp"].
   * In multi-agent setups you can point directly to the local binary
   * (e.g. "./node_modules/.bin/sic-escrow-mcp") to avoid concurrent npx cache races.
   */
  command?: string;
  args?: string[];
  prefix?: string;
}

/**
 * Builds an AWS Strands `McpClient` connected over stdio to `npx -y sic-escrow-mcp`
 * (or a custom local binary), ready to pass directly into `new Agent({ tools: [client] })`.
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

  const command = options.command ?? "npx";
  const args = options.args ?? (options.command ? [] : ["-y", "sic-escrow-mcp"]);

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
