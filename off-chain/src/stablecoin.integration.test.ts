import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { quantityOf } from "./budget.js";
import { Grant, keyHashOf, PAYOUT_LOVELACE, readPeriodState, SCRIPTS_VERSION } from "./grant.js";
import { blockfrostReader, grantHistory } from "./history.js";
import { launchProtocol } from "./protocol.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { refusalText } from "./refusal.js";
import { mintTusd, TUSD } from "./stablecoin.js";

// A whole grant counted in a stablecoin, on a local Yaci devnet: tUSD, a test
// token the funder mints. The fee is paid in lovelace and tUSD, every cap
// counts tUSD, the tranche floor holds tUSD back, and the close refunds the
// tUSD. Runs only when a devnet is up.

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

/** Everything an address holds of `unit`. */
async function held(provider: YaciProvider, address: string, unit: string): Promise<bigint> {
  return (await provider.fetchAddressUTxOs(address)).reduce((n, u) => n + quantityOf(u.output.amount, unit), 0n);
}

(indexerUrl ? describe : describe.skip)("A stablecoin grant on a Yaci devnet", () => {
  it("counts tUSD in the fee, the caps, the tranche floor and the refund", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const funder = await newWallet(provider, ["10", "20", "1000"]);
    const lead = await newWallet(provider, ["10", "100"]);
    const payee = await newWallet(provider, []);
    const outsider = await newWallet(provider, []);
    const feeSink = await newWallet(provider, []);
    const leadKey = keyHashOf(lead.address);
    const network = await resolveNetwork(
      { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: funder.words },
      provider,
    );
    const input = { provider, network };

    // The funder mints 10,000 tUSD under its own key.
    const minted = await mintTusd({ ...input, wallet: funder.wallet, quantity: 10_000n * TUSD });
    await waitForTx(provider, await submit(minted.built), funder.address);
    const budget = minted.budget;
    const unit = budget.policyId + budget.assetName;
    expect(await held(provider, funder.address, unit)).toBe(10_000n * TUSD);

    const launched = await launchProtocol({
      ...input,
      wallet: funder.wallet,
      config: { feeAddress: feeSink.address, flatFee: 2n * ADA, feeBps: 100, paused: false },
    });
    await waitForTx(provider, await submit(launched.built));

    // 1,000 tUSD, of which 900 stays locked; 20 ADA rides along for min-ADA.
    const opened = await Grant.open({
      ...input,
      funder: funder.wallet,
      team: { members: [leadKey], threshold: 1 },
      rules: {
        perPaymentCap: Number(100n * TUSD),
        periodMs: 7 * 24 * 3600 * 1000,
        periodCap: Number(250n * TUSD),
        payees: [payee.address, lead.address],
        budget,
      },
      applyDelay: 20_000,
      protocol: launched.deployment,
      lovelace: 20n * ADA,
      amount: 1_000n * TUSD,
      locked: 900n * TUSD,
      submit: async (built) => {
        const hash = await submit(built);
        await waitForTx(provider, hash);
        return hash;
      },
    });
    const { grant, mintTx } = opened;
    const { hashes } = grant.scripts;
    expect(grant.scripts.unit).toBe(unit);
    // Asset per-payment and per-period caps, the payee list, the min-ADA bound, the floor.
    expect(grant.scripts.spenders).toHaveLength(5);
    // The fee: 2 ADA flat plus 1% of the 20 ADA in lovelace, and 1% of the tUSD in tUSD.
    expect(opened.fee).toBe(2_200_000n);
    expect(opened.assetFee).toBe(10n * TUSD);
    expect(await held(provider, feeSink.address, unit)).toBe(10n * TUSD);
    expect(await held(provider, feeSink.address, "lovelace")).toBe(2_200_000n);
    expect(await grant.holdings()).toEqual({ amount: 1_000n * TUSD, lovelace: 20n * ADA });

    // A top-up of 100 tUSD pays 1 tUSD, and the min-ADA its fee output needs.
    await waitForTx(provider, await submit(await grant.fund(funder.wallet, 100n * TUSD)));
    expect(await grant.balance()).toBe(1_100n * TUSD);
    expect(await held(provider, feeSink.address, unit)).toBe(11n * TUSD);

    const pay = (tusd: bigint, to = payee.address) =>
      grant.pay({ member: lead.wallet, signers: [leadKey], payee: to, amount: tusd * TUSD });

    // 200 tUSD is released. 80 goes out, with its min-ADA from the account.
    await waitForTx(provider, await submit(await pay(80n)));
    expect(await held(provider, payee.address, unit)).toBe(80n * TUSD);
    expect(await grant.holdings()).toEqual({ amount: 1_020n * TUSD, lovelace: 20n * ADA - PAYOUT_LOVELACE });

    // 100 tUSD is not under the 100 tUSD cap.
    expect(await refusalText(pay(100n))).toContain(hashes.perPayment);
    // Nobody off the payee list, even a little.
    expect(await refusalText(pay(10n, outsider.address))).toContain(hashes.payees);

    // 90 more: 170 of the week's 250, and 30 tUSD left above the floor.
    await waitForTx(provider, await submit(await pay(90n)));
    // 50 would dip 20 tUSD into the locked tranche.
    expect(await refusalText(pay(50n))).toContain(hashes.floor!);

    // Milestone met: only 400 tUSD stays locked.
    const proposal = await grant.proposeRelease(funder.wallet, 400n * TUSD);
    await waitForTx(provider, await submit(proposal.built));
    await waitUntil(provider, proposal.applyAfter);
    await waitForTx(provider, await submit(await grant.applyRelease(funder.wallet)));
    expect(await grant.tranches()).toEqual({ locked: 400n * TUSD, pending: null });

    // Released is not unlimited: 90 more would take the week to 260 of 250.
    expect(await refusalText(pay(90n))).toContain(hashes.perPeriod);
    // 80 takes it to exactly 250.
    await waitForTx(provider, await submit(await pay(80n)));
    expect(readPeriodState(await grant.walletUtxo(), hashes.perPeriod).accSpend).toBe(Number(250n * TUSD));
    expect(await grant.balance()).toBe(850n * TUSD);

    // The public record, rebuilt from the opening transaction alone.
    const reader = blockfrostReader(indexerUrl);
    const rebuilt = await Grant.fromChain(input, reader, mintTx);
    expect(rebuilt.deployment.version).toBe(SCRIPTS_VERSION);
    expect(rebuilt.deployment.rules.budget).toEqual(budget);
    expect(rebuilt.scripts.walletAddress).toBe(grant.scripts.walletAddress);

    // Notice, then close: the 850 tUSD and the remaining ADA go back.
    const before = await held(provider, funder.address, unit);
    const notice = await grant.giveNotice(funder.wallet);
    await waitForTx(provider, await submit(notice.built));
    await waitUntil(provider, notice.applyAfter);
    await waitForTx(provider, await submit(await grant.applyTeam(funder.wallet)));
    await waitForTx(provider, await submit(await grant.close(funder.wallet)));
    await expect(grant.walletUtxo()).rejects.toThrow();
    expect((await held(provider, funder.address, unit)) - before).toBe(850n * TUSD);

    const events = await grantHistory(reader, rebuilt.where());
    expect(events.map((e) => e.kind).join(" ")).toBe(
      ["opened", "topped-up", "paid", "paid", "release-proposed", "released", "paid", "notice-given", "notice-ended", "closed"].join(" "),
    );
    expect(events[0]).toMatchObject({ kind: "opened", amount: 1_000n * TUSD, lovelace: 20n * ADA, assetFee: 10n * TUSD });
    expect(events[1]).toMatchObject({ kind: "topped-up", amount: 100n * TUSD, assetFee: 1n * TUSD });
    expect(events.filter((e) => e.kind === "paid").map((e) => (e as { amount: bigint }).amount)).toEqual([
      80n * TUSD,
      90n * TUSD,
      80n * TUSD,
    ]);
    expect(events.find((e) => e.kind === "released")).toMatchObject({ locked: 400n * TUSD, released: 500n * TUSD });
    expect(events.at(-1)).toMatchObject({ kind: "closed", refunded: 850n * TUSD });
  }, 900_000);

  it("lets no money in while the protocol fee is above the cap", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const funder = await newWallet(provider, ["10", "20", "300"]);
    const network = await resolveNetwork(
      { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: funder.words },
      provider,
    );
    const input = { provider, network };
    // 6%: one point over the 5% grant_guard allows.
    const launched = await launchProtocol({
      ...input,
      wallet: funder.wallet,
      config: { feeAddress: funder.address, flatFee: 2n * ADA, feeBps: 600, paused: false },
    });
    await waitForTx(provider, await submit(launched.built));
    // The team Settings and the reference scripts land; the account itself,
    // where money enters, is refused by grant_guard.
    const landed: string[] = [];
    const refused = await refusalText(
      Grant.open({
        ...input,
        funder: funder.wallet,
        team: { members: [keyHashOf(funder.address)], threshold: 1 },
        rules: { perPaymentCap: Number(10n * ADA), periodMs: 604_800_000, periodCap: Number(20n * ADA), payees: [funder.address] },
        applyDelay: 20_000,
        protocol: launched.deployment,
        lovelace: 50n * ADA,
        submit: async (built) => {
          const hash = await submit(built);
          await waitForTx(provider, hash);
          landed.push(hash);
          return hash;
        },
      }),
    );
    expect(refused).not.toBe("");
    expect(landed).toHaveLength(2);
  }, 600_000);
});
