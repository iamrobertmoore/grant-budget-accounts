import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, output, TxBuilder, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { Grant, grantScripts, keyHashOf } from "./grant.js";
import { launchProtocol } from "./protocol.js";
import { resolveNetwork, waitForTx } from "./node.js";

// The auditor's threat list, attacked on a local Yaci devnet. Each attack is
// built the way an attacker would build it; each must be refused by a script
// (the transaction fails to build because evaluation fails), and the grant's
// balance must not move. Runs only when a devnet is up (INDEXER_URL set).

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

const ADA = 1_000_000n;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function submit(built: BuiltTx): Promise<string> {
  await built.sign();
  await built.submit();
  return built.txHash;
}

async function newWallet(provider: YaciProvider, topups: string[]) {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  for (const ada of topups) await provider.addressTopup(address, ada);
  for (let i = 0; i < 60; i++) {
    if ((await provider.fetchAddressUTxOs(address)).length >= topups.length) break;
    await wait(1000);
  }
  return { wallet, address, words };
}


(indexerUrl ? describe : describe.skip)("Threats, attacked on a Yaci devnet", () => {
  it("refuses forged datums, straddled periods, team changes by the team, and keeps stray deposits out", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const funder = await newWallet(provider, ["10", "1000"]);
    const lead = await newWallet(provider, ["10", "100"]);
    const payee = await newWallet(provider, []);
    const leadKey = keyHashOf(lead.address);
    const network = await resolveNetwork(
      { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: funder.words },
      provider,
    );
    const input = { provider, network };
    const launched = await launchProtocol({
      ...input,
      wallet: funder.wallet,
      config: { feeAddress: funder.address, flatFee: 2n * ADA, feeBps: 100, paused: false },
    });
    await waitForTx(provider, await submit(launched.built));
    const periodMs = 7 * 24 * 3600 * 1000;
    const { grant } = await Grant.open({
      ...input,
      funder: funder.wallet,
      team: { members: [leadKey], threshold: 1 },
      rules: { perPaymentCap: Number(20n * ADA), periodMs, periodCap: Number(30n * ADA), payees: [payee.address, lead.address] },
      applyDelay: 20_000,
      protocol: launched.deployment,
      lovelace: 100n * ADA,
      submit: async (built) => {
        const hash = await submit(built);
        await waitForTx(provider, hash);
        return hash;
      },
    });
    const refusal = async (p: Promise<unknown>) => {
      const e = await p.then(() => null, (err) => String((err as Error)?.message ?? err));
      return e ?? "accepted";
    };
    const pay = (ada: bigint, tamper?: { accSpend?: number; validUntil?: number }) =>
      grant.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: ada * ADA, tamper });

    // Spend 15 of the week's 30 ADA, honestly.
    await waitForTx(provider, await submit(await pay(15n)));

    // Continuing-output swap: pay 10 ADA but write a running total of 0 into
    // the account's next datum, to reset the week. Refused by
    // lovelace_spending_period_limit, which checks the new total.
    expect(await refusal(pay(10n, { accSpend: 0 }))).toMatch(/script evaluation failed/);

    // Period straddling: a validity window running past the end of the week,
    // so the payment could count against either week. Refused.
    const periodEnd = (Math.floor(Date.now() / periodMs) + 1) * periodMs;
    expect(await refusal(pay(5n, { validUntil: periodEnd + 3_600_000 }))).toMatch(/script evaluation failed/);

    // Who can queue a change: the team lead proposing a new team (with its own
    // key as proposer). Only the funder's key may propose: refused.
    expect(
      await refusal(grant.proposeTeam(lead.wallet, { members: [leadKey], threshold: 1 }, undefined, leadKey)),
    ).toMatch(/script evaluation failed/);

    // Fee skipped by funding the script address directly: 50 ADA sent to the
    // account's address without the deposit gate. It never joins the account
    // (the balance is only what the NFT's UTxO holds), so no budget appears.
    const before = await grant.balance();
    const stray = await new TxBuilder({ network, provider }).build(
      [output({ address: grant.scripts.walletAddress, value: { lovelace: 50n * ADA } })],
      { payer: funder.wallet },
    );
    await waitForTx(provider, await submit(stray));
    expect(await grant.balance()).toBe(before);

    // And the honest path still works after all that: 10 more ADA this week.
    await waitForTx(provider, await submit(await pay(10n)));
    expect(await grant.balance()).toBe(before - 10n * ADA);
  }, 900_000);
});

describe("Double satisfaction", () => {
  it("gives every grant its own account address, so one output cannot satisfy two accounts", () => {
    const base = {
      funderKeyHash: "a".repeat(56),
      refundAddress: "addr_test1vz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzerspjrlsz",
      applyDelay: 60_000,
      rules: { perPaymentCap: 1, periodMs: 1, periodCap: 1, payees: [] },
      protocol: { seedUtxo: { txHash: "c".repeat(64), outputIndex: 0 }, authKeyHash: "a".repeat(56), applyDelay: 0, config: { feeAddress: "addr_test1vz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzerspjrlsz", flatFee: "0", feeBps: 0, paused: false } },
    };
    const one = grantScripts({ ...base, teamSeed: { txHash: "1".repeat(64), outputIndex: 0 }, walletSeed: { txHash: "2".repeat(64), outputIndex: 0 } } as never, 0);
    const two = grantScripts({ ...base, teamSeed: { txHash: "3".repeat(64), outputIndex: 0 }, walletSeed: { txHash: "4".repeat(64), outputIndex: 0 } } as never, 0);
    expect(one.walletAddress).not.toBe(two.walletAddress);
    expect(one.walletUnit).not.toBe(two.walletUnit);
    expect(one.admin.code).not.toBe(two.admin.code);
  });
});
