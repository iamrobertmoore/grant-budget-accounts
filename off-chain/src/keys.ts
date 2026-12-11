import { deserializeAddress } from "@meshsdk/core";

/** Payment key hash behind an address. */
export function keyHashOf(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error(`${address} has no payment key`);
  return pubKeyHash;
}
