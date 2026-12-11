import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { Grant, keyHashOf } from "./grant.js";
import { blockfrostReader, grantHistory } from "./history.js";
import { launchProtocol } from "./protocol.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { refusalText } from "./refusal.js";

// A committee as the funder, on a local Yaci devnet: a native 2-of-3
// multisig owns the grant. Any two of its keys can open, release and close;
// one key alone cannot act for the funder. Runs only when a devnet is up.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

const ADA = 1_000_000n;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function submit(built: BuiltTx, signers?: MeshWallet[]): Promise<string> {
  await built.sign(signers ? { signers } : undefined);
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


(indexerUrl ? describe : describe.skip)("A 2-of-3 committee as the funder, on a Yaci devnet", () => {
  it("lets any two of the committee act for the funder, and never one alone", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const [a, b, c] = [
      await newWallet(provider, ["10", "20", "1000"]),
      await newWallet(provider, ["10"]),
      await newWallet(provider, ["10"]),
    ];
    const lead = await newWallet(provider, ["10", "100"]);
    const payee = await newWallet(provider, []);
    const leadKey = keyHashOf(lead.address);
    const committee = { keys: [a, b, c].map((w) => keyHashOf(w.address)), required: 2 };
    const network = await resolveNetwork(
      { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: a.words },
      provider,
    );
    const input = { provider, network };
    const launched = await launchProtocol({
      ...input,
      wallet: a.wallet,
      config: { feeAddress: a.address, flatFee: 2n * ADA, feeBps: 100, paused: false },
    });
    await waitForTx(provider, await submit(launched.built));
    const signedBy = (...ws: { wallet: MeshWallet }[]) => async (built: BuiltTx) => {
      const hash = await submit(built, ws.map((w) => w.wallet));
      await waitForTx(provider, hash);
      return hash;
    };

    // Opened by a, approved by a and b. a pays.
    const { grant, mintTx } = await Grant.open({
      ...input,
      funder: a.wallet,
      funderMultisig: committee,
      team: { members: [leadKey], threshold: 1 },
      rules: { perPaymentCap: Number(50n * ADA), periodMs: 7 * 24 * 3600 * 1000, periodCap: Number(100n * ADA), payees: [payee.address, lead.address] },
      applyDelay: 20_000,
      protocol: launched.deployment,
      lovelace: 100n * ADA,
      locked: 60n * ADA,
      submit: signedBy(a, b),
    });
    expect(grant.deployment.funderMultisig).toEqual(committee);
    // The guard's funder is the committee's script, not a's key.
    const rebuilt = await Grant.fromChain(input, blockfrostReader(indexerUrl), mintTx);
    expect(rebuilt.scripts.admin.code).toBe(grant.scripts.admin.code);
    expect(rebuilt.deployment.funderMultisig).toEqual(committee);

    // The team pays from what is released.
    await waitForTx(provider, await submit(await grant.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: 30n * ADA })));

    // One committee key alone cannot act for the funder: the ledger rejects
    // the committee script's witness (ScriptWitnessNotValidatingUTXOW).
    const alone = await grant.proposeTeam(a.wallet, { members: [keyHashOf(a.address)], threshold: 1 });
    await expect(submit(alone.built, [a.wallet])).rejects.toThrow();

    // a and c announce a release; b and c apply it after the delay.
    const release = await grant.proposeRelease(a.wallet, 20n * ADA);
    await waitForTx(provider, await submit(release.built, [a.wallet, c.wallet]));
    await waitUntil(provider, release.applyAfter);
    await waitForTx(provider, await submit(await grant.applyRelease(b.wallet), [b.wallet, c.wallet]));
    expect(await grant.tranches()).toEqual({ locked: 20n * ADA, pending: null });

    // a and b give notice to close. The team keeps paying during the notice...
    const notice = await grant.giveNotice(a.wallet);
    await waitForTx(provider, await submit(notice.built, [a.wallet, b.wallet]));
    // The guard refuses a close while the team can still pay.
    expect(await refusalText(grant.close(b.wallet))).toContain(grant.scripts.hashes.admin);
    await waitForTx(provider, await submit(await grant.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: 5n * ADA })));
    await waitUntil(provider, notice.applyAfter);
    await waitForTx(provider, await submit(await grant.applyTeam(c.wallet), [c.wallet, a.wallet]));
    // ...and once it has run out, the team can sign nothing.
    expect(await refusalText(grant.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: 1n * ADA }))).toContain(grant.scripts.walletHash);

    // b and c close it; everything goes back to the refund address.
    const balance = await grant.balance();
    await waitForTx(provider, await submit(await grant.close(b.wallet), [b.wallet, c.wallet]));
    await expect(grant.walletUtxo()).rejects.toThrow();
    const closed = (await grantHistory(blockfrostReader(indexerUrl), grant.where())).at(-1);
    expect(closed).toMatchObject({ kind: "closed", refunded: balance, to: a.address });
  }, 900_000);
});
