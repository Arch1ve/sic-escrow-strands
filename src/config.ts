import { asAddress } from "sic-escrow-mcp";
import type { Address } from "viem";

export const BASE_MAINNET_CHAIN_ID = 8453;
export const SUPPORTED_CHAIN_IDS = new Set([31337, 1337, 84532, BASE_MAINNET_CHAIN_ID]);
export const USDC_DECIMALS = 6;

export interface SicStrandsConfig {
  rpcUrl: string;
  escrow: Address;
  usdc: Address;
  /** Signing key for write tools. Omit for read-only agents. Never logged or returned. */
  privateKey?: string;
  /** Must be explicitly true to allow on-chain write tools. Defaults to false (safe read-only). */
  allowWrites?: boolean;
  /** Must be explicitly true (or env SIC_MAINNET=true) to operate on Base mainnet (8453). Defaults to false. */
  allowMainnet?: boolean;
}

export function envFlag(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[name]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function assertSafeChain(chainId: number, allowMainnet = false): void {
  if (!SUPPORTED_CHAIN_IDS.has(chainId)) {
    throw new Error(
      `Unsupported chain id ${chainId}. Supported chains: local Anvil (31337/1337), Base Sepolia (84532), or Base mainnet (8453 with SIC_MAINNET=true).`,
    );
  }
  if (chainId === BASE_MAINNET_CHAIN_ID && !allowMainnet) {
    throw new Error(
      "Refusing to run on Base mainnet (chain id 8453) without explicit opt-in. Set SIC_MAINNET=true or pass allowMainnet: true.",
    );
  }
}

export function redactSecrets(text: string, secrets: Array<string | undefined>): string {
  let out = text;
  for (const secret of secrets) {
    const trimmed = secret?.trim();
    if (!trimmed || trimmed.length < 8) continue;
    const bare = trimmed.replace(/^0x/i, "");
    const escaped = bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(?:0x)?${escaped}`, "gi"), "[redacted]");
  }
  return out;
}

export function parseUsdcAmount(amountUsdc: string): bigint {
  const trimmed = amountUsdc.trim();
  if (!/^\d+(?:\.\d{1,6})?$/.test(trimmed)) {
    throw new Error(`Invalid USDC amount "${amountUsdc}". Use a positive decimal with up to 6 fractional digits (e.g. "10" or "1.50").`);
  }
  const [whole, frac = ""] = trimmed.split(".");
  const baseUnits = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(USDC_DECIMALS, "0"));
  if (baseUnits <= 0n) {
    throw new Error("USDC amount must be greater than zero.");
  }
  return baseUnits;
}

export function loadSicConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  keyVar = "SIC_PRIVATE_KEY",
): SicStrandsConfig {
  const rpcUrl = env.SIC_RPC_URL?.trim();
  const escrowRaw = env.SIC_ESCROW_ADDRESS?.trim();
  const usdcRaw = env.SIC_USDC_ADDRESS?.trim();

  if (!rpcUrl) throw new Error("Missing SIC_RPC_URL environment variable.");
  if (!escrowRaw) throw new Error("Missing SIC_ESCROW_ADDRESS environment variable.");
  if (!usdcRaw) throw new Error("Missing SIC_USDC_ADDRESS environment variable.");

  return {
    rpcUrl,
    escrow: asAddress(escrowRaw, "SIC_ESCROW_ADDRESS"),
    usdc: asAddress(usdcRaw, "SIC_USDC_ADDRESS"),
    privateKey: env[keyVar]?.trim() || undefined,
    allowWrites: envFlag("SIC_ALLOW_WRITES", env),
    allowMainnet: envFlag("SIC_MAINNET", env),
  };
}
