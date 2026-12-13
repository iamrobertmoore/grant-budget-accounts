import { readFileSync } from "node:fs";

import { serializeRewardAddress } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { grantScripts } from "./grant.js";
import { parseGrantRecord } from "./history.js";

// Grants opened before stablecoin budgets keep their scripts: their records
// have no `version`, and the frozen v2 code must re-derive exactly what is
// live on preprod. Each fixture is public chain data from the grant's
// opening transaction: its metadata record, the account's address and NFT
// policy, the admin guard's zero withdrawal and the stake registrations of
// every rule script and the deposit gate. They stay valid after the grants
// are reopened on the new scripts: these accounts remain on chain.

type Opening = {
  mintTx: string;
  record: unknown;
  walletAddress: string;
  walletPolicy: string;
  adminWithdrawal: string[];
  registered: string[];
};

const fixture = (name: string): Opening =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf-8")) as Opening;

const reward = (hash: string) => serializeRewardAddress(hash, true, 0);

describe.each(["preprod-showcase", "preprod-milestones"])("the live %s grant", (file) => {
  const opening = fixture(`${file}-open`);
  const record = parseGrantRecord(opening.record);

  it("is a pre-budget record", () => {
    expect(record).not.toBeNull();
    expect(record!.version).toBeUndefined();
    expect(record!.rules.budget).toBeUndefined();
  });

  it("re-derives its exact script hashes from the frozen v2 code", () => {
    const s = grantScripts(record!, 0);
    expect(s.walletAddress).toBe(opening.walletAddress);
    expect(s.walletHash).toBe(opening.walletPolicy);
    expect(opening.adminWithdrawal).toContain(reward(s.hashes.admin));
    const derived = [s.hashes.perPayment, s.hashes.perPeriod, s.hashes.payees, s.hashes.gate, ...(s.hashes.floor ? [s.hashes.floor] : [])];
    expect(derived.map(reward).sort()).toEqual([...opening.registered].sort());
    expect(s.unit).toBe("lovelace");
  });
});
