#!/usr/bin/env bash
# One-command local Anvil demo for sic-escrow-strands.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ -d "${HOME}/.foundry/bin" ]]; then
  export PATH="${HOME}/.foundry/bin:${PATH}"
fi

for cmd in anvil forge cast node npm; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Missing required command: $cmd" >&2
    exit 1
  fi
done

PORT="${SIC_DEMO_PORT:-18545}"
RPC="http://127.0.0.1:${PORT}"
ANVIL_DEPLOYER_KEY="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
# Public Foundry Anvil Account #3 (Poster, distinct from feeRecipient Account #1)
ANVIL_POSTER_ADDR="0x90F79bf6EB2c4f870365E785982E1f101E93b906"

SIC_REPO="${SIC_ESCROW_REPO:-$ROOT/../sprint5-sic-escrow}"
TEMP_CLONE=""
if [[ ! -f "$SIC_REPO/script/DeployLocal.s.sol" ]]; then
  TEMP_CLONE="$(mktemp -d)"
  echo "Cloning siccfo/sic-escrow into $TEMP_CLONE for local Anvil deploy..."
  git clone --depth 1 https://github.com/siccfo/sic-escrow.git "$TEMP_CLONE" >/dev/null 2>&1
  SIC_REPO="$TEMP_CLONE"
fi

if [[ ! -d "$SIC_REPO/lib/forge-std" || ! -d "$SIC_REPO/lib/openzeppelin-contracts" ]]; then
  echo "Installing pinned Foundry dependencies in $SIC_REPO..."
  (cd "$SIC_REPO" && forge install --no-git foundry-rs/forge-std@v1.11.0 OpenZeppelin/openzeppelin-contracts@v5.3.0 >/dev/null)
fi

ANVIL_PID=""
cleanup() {
  if [[ -n "${ANVIL_PID}" ]] && kill -0 "${ANVIL_PID}" 2>/dev/null; then
    kill "${ANVIL_PID}" 2>/dev/null || true
    wait "${ANVIL_PID}" 2>/dev/null || true
  fi
  if [[ -n "${TEMP_CLONE}" && -d "${TEMP_CLONE}" ]]; then
    rm -rf "${TEMP_CLONE}"
  fi
}
trap cleanup EXIT

echo "Starting local Anvil on ${RPC} (chainId 31337)..."
anvil --host 127.0.0.1 --port "${PORT}" --chain-id 31337 --silent > /tmp/sic-strands-anvil.log 2>&1 &
ANVIL_PID=$!

for _ in $(seq 1 50); do
  if cast chain-id --rpc-url "${RPC}" >/dev/null 2>&1; then
    break
  fi
  sleep 0.1
done

echo "Deploying MockUSDC + SICEscrow via DeployLocal.s.sol..."
(
  cd "$SIC_REPO"
  PRIVATE_KEY="${ANVIL_DEPLOYER_KEY}" forge script script/DeployLocal.s.sol:DeployLocal \
    --rpc-url "${RPC}" \
    --broadcast \
    --non-interactive >/dev/null
)

BROADCAST_JSON="$SIC_REPO/broadcast/DeployLocal.s.sol/31337/run-latest.json"
read -r USDC_ADDR ESCROW_ADDR < <(node -e '
const fs = require("fs");
const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const usdc = data.transactions.find(t => t.contractName === "MockUSDC")?.contractAddress;
const escrow = data.transactions.find(t => t.contractName === "SICEscrow")?.contractAddress;
if (!usdc || !escrow) { console.error("Failed to parse deployed addresses"); process.exit(1); }
console.log(usdc, escrow);
' "$BROADCAST_JSON")

echo "Minting 100.000000 MockUSDC to PosterAgent (${ANVIL_POSTER_ADDR})..."
cast send "${USDC_ADDR}" "mint(address,uint256)" "${ANVIL_POSTER_ADDR}" 100000000 \
  --rpc-url "${RPC}" \
  --private-key "${ANVIL_DEPLOYER_KEY}" >/dev/null

SIC_RPC_URL="${RPC}" \
SIC_USDC_ADDRESS="${USDC_ADDR}" \
SIC_ESCROW_ADDRESS="${ESCROW_ADDR}" \
npx tsx examples/two-agent-demo.ts --execute
