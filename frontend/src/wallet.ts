import { BrowserWallet, keyHashOf } from "grant-budget-accounts-off-chain/browser";

// The connected CIP-30 wallet, shared by every view.

export type Connected = { name: string; wallet: BrowserWallet; address: string; keyHash: string };

let current: Connected | null = null;
const listeners = new Set<() => void>();

export const connected = () => current;
export const onWallet = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
const notify = () => {
  for (const f of listeners) f();
};

export function installed(): { id: string; name: string; icon: string }[] {
  try {
    return BrowserWallet.getInstalledWallets();
  } catch {
    return [];
  }
}

export async function connect(id: string): Promise<Connected> {
  const wallet = await BrowserWallet.enable(id);
  const networkId = await wallet.getNetworkId();
  if (networkId !== 0) throw new Error("Switch your wallet to the preprod test network, then connect again.");
  const address = await wallet.getChangeAddress();
  current = { name: id, wallet, address, keyHash: keyHashOf(address) };
  localStorage.setItem("wallet", id);
  notify();
  return current;
}

export function disconnect(): void {
  current = null;
  localStorage.removeItem("wallet");
  notify();
}

/** Reconnect silently to the wallet used last time, if it is still allowed. */
export async function restore(): Promise<void> {
  const id = localStorage.getItem("wallet");
  if (!id || !installed().some((w) => w.id === id)) return;
  try {
    await connect(id);
  } catch {
    localStorage.removeItem("wallet");
  }
}

/**
 * The connected wallet, with its coins read from the chain rather than from
 * the wallet: a browser wallet can keep listing coins a transaction spent
 * minutes ago, and a payment built on one is refused. Falls back to the
 * wallet's own list if the chain read fails.
 */
export function readingChain<W extends BrowserWallet>(wallet: W, fetchAddressUTxOs: (a: string) => Promise<unknown[]>): W {
  return new Proxy(wallet, {
    get(target, prop, receiver) {
      if (prop === "getUtxos") {
        return async () => {
          try {
            const used = await target.getUsedAddresses().catch(() => [] as string[]);
            const addresses = [...new Set([await target.getChangeAddress(), ...used])];
            return (await Promise.all(addresses.map((a) => fetchAddressUTxOs(a)))).flat();
          } catch {
            return target.getUtxos();
          }
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}
