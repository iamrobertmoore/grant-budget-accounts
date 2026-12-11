import { blockfrostReader, BlockfrostProvider, type ChainReader, koiosReader, KoiosProvider } from "grant-budget-accounts-off-chain/browser";

// One provider for building transactions and one reader for history, both
// from the same backend: keyless Koios by default, or a Blockfrost-compatible
// API (Demeter, Blockfrost) when the runner sets one.

export const NETWORK = (import.meta.env.VITE_NETWORK as string) || "preprod";
const bfUrl = ((import.meta.env.VITE_BLOCKFROST_URL as string) || "").replace(/\/+$/, "").replace(/\/api\/v0$/, "");
const bfKey = (import.meta.env.VITE_BLOCKFROST_KEY as string) || "";
const koiosToken = (import.meta.env.VITE_KOIOS_TOKEN as string) || "";

const KOIOS_PROXY = `${location.origin}/koios`;

function makeProvider() {
  if (bfUrl && bfKey) {
    const p = new BlockfrostProvider(`${bfUrl}/api/v0`);
    const http = (p as unknown as { _axiosInstance?: { defaults: { headers: { common: Record<string, string> } } } })._axiosInstance;
    if (http) http.defaults.headers.common.project_id = bfKey;
    return p;
  }
  const p = koiosToken ? new KoiosProvider(NETWORK as "preprod", koiosToken) : new KoiosProvider(NETWORK as "preprod");
  // Koios sends no CORS header on its responses, so the page reaches it
  // through a same-origin path: Vite's proxy locally, a rewrite on Vercel.
  const http = (p as unknown as { _axiosInstance?: { defaults: { baseURL?: string } } })._axiosInstance;
  if (http) http.defaults.baseURL = KOIOS_PROXY;
  return p;
}

export const provider = makeProvider();
export const reader: ChainReader = bfUrl && bfKey ? blockfrostReader(`${bfUrl}/api/v0`, bfKey) : koiosReader(NETWORK, koiosToken || undefined, KOIOS_PROXY);
export const backend = bfUrl && bfKey ? new URL(bfUrl).host : koiosToken ? "Koios (token)" : "Koios";
export const networkInput = NETWORK as "preprod";

export const explorer = {
  tx: (h: string) => `https://${NETWORK === "mainnet" ? "" : `${NETWORK}.`}cexplorer.io/tx/${h}`,
  address: (a: string) => `https://${NETWORK === "mainnet" ? "" : `${NETWORK}.`}cexplorer.io/address/${a}`,
};

/** Wait until a submitted transaction's outputs are visible. */
export async function confirmed(txHash: string, timeoutMs = 300_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await provider.fetchUTxOs(txHash)).length > 0) return;
    } catch {
      // not indexed yet
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`Transaction ${txHash.slice(0, 10)}… was not confirmed in time`);
}
