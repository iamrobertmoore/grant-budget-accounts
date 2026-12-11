import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { Grant, keyHashOf } from "./grant.js";
import { blockfrostReader, grantHistory } from "./history.js";
import { launchProtocol } from "./protocol.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { refusalText } from "./refusal.js";

// Milestone tranches on a local Yaci devnet: part of the grant stays locked
// until the funder releases it. The team cannot spend into the locked part,
// an announced release does nothing until its delay has passed, and the
// public history shows both steps. Runs only when a devnet is up.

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


(indexerUrl ? describe : describe.skip)("Milestone tranches on a Yaci devnet", () => {
  it("holds the locked tranche until the funder's release takes effect", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const funder = await newWallet(provider, ["10", "20", "1000"]);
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
    const { grant, mintTx } = await Grant.open({
      ...input,
      funder: funder.wallet,
      team: { members: [leadKey], threshold: 1 },
      rules: {
        perPaymentCap: Number(100n * ADA),
        periodMs: 7 * 24 * 3600 * 1000,
        periodCap: Number(250n * ADA),
        payees: [payee.address, lead.address],
      },
      applyDelay: 20_000,
      protocol: launched.deployment,
      lovelace: 300n * ADA,
      locked: 200n * ADA,
      submit: async (built) => {
        const hash = await submit(built);
        await waitForTx(provider, hash);
        return hash;
      },
    });
    expect(grant.scripts.spenders).toHaveLength(4);
    expect(await grant.tranches()).toEqual({ locked: 200n * ADA, pending: null });
    const pay = (ada: bigint) =>
      grant.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: ada * ADA });
    // Each refusal must name the floor's own script hash.
    const floor = grant.scripts.hashes.floor!;

    // 100 of the 300 ADA is released: 60 goes out, 40 is left to spend.
    await waitForTx(provider, await submit(await pay(60n)));
    expect(await grant.balance()).toBe(240n * ADA);
    // 50 more would dip 10 ADA into the locked tranche.
    expect(await refusalText(pay(50n))).toContain(floor);
    // Up to the floor exactly is fine.
    await waitForTx(provider, await submit(await pay(40n)));
    expect(await grant.balance()).toBe(200n * ADA);
    expect(await refusalText(pay(1n))).toContain(floor);

    // Milestone met: the funder announces that only 100 ADA stays locked.
    const proposal = await grant.proposeRelease(funder.wallet, 100n * ADA);
    await waitForTx(provider, await submit(proposal.built));
    expect(await grant.tranches()).toEqual({
      locked: 200n * ADA,
      pending: { locked: 100n * ADA, applyAfter: proposal.applyAfter },
    });
    // Announced is not released: the floor still stands until it is applied.
    expect(await refusalText(pay(30n))).toContain(floor);
    await expect(grant.applyRelease(funder.wallet)).rejects.toThrow();
    await waitUntil(provider, proposal.applyAfter);
    await waitForTx(provider, await submit(await grant.applyRelease(funder.wallet)));
    expect(await grant.tranches()).toEqual({ locked: 100n * ADA, pending: null });

    // The released 100 ADA is now spendable, and no more.
    await waitForTx(provider, await submit(await pay(70n)));
    expect(await refusalText(pay(31n))).toContain(floor);
    expect(await grant.balance()).toBe(130n * ADA);

    // The public record: rebuilt from the opening transaction, with the release in it.
    const reader = blockfrostReader(indexerUrl);
    const rebuilt = await Grant.fromChain(input, reader, mintTx);
    expect(rebuilt.deployment.tranches?.locked).toBe(Number(200n * ADA));
    const events = await grantHistory(reader, rebuilt.where());
    expect(events.map((e) => e.kind).join(" ")).toBe(
      ["opened", "paid", "paid", "release-proposed", "released", "paid"].join(" "),
    );
    const released = events.find((e) => e.kind === "released");
    expect(released).toMatchObject({ locked: 100n * ADA, released: 100n * ADA });

    // The funder can still close, after notice: everything, the locked part included, goes back.
    const notice = await grant.giveNotice(funder.wallet);
    await waitForTx(provider, await submit(notice.built));
    await waitUntil(provider, notice.applyAfter);
    await waitForTx(provider, await submit(await grant.applyTeam(funder.wallet)));
    await waitForTx(provider, await submit(await grant.close(funder.wallet)));
    await expect(grant.walletUtxo()).rejects.toThrow();
    const closed = (await grantHistory(reader, rebuilt.where())).at(-1);
    expect(closed).toMatchObject({ kind: "closed", refunded: 130n * ADA });
  }, 900_000);
});
