import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { type BuiltTx, MeshWallet, YaciProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { decodeTeamSettings, Grant, keyHashOf } from "./grant.js";
import { blockfrostReader, grantHistory } from "./history.js";
import { launchProtocol } from "./protocol.js";
import { markInvalid, refusalEvaluator, refusalText } from "./refusal.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";

// The grant lifecycle on a local Yaci devnet, end to end. Each rejection here
// is one an attacker (or a careless team lead) would try first, and each is
// refused by the unmodified library scripts:
//
//   over the per-payment cap      lovelace_spending_limit
//   to a payee not on the list    full_recipient_allow_list
//   over the per-period cap       lovelace_spending_period_limit
//   team change before the delay  settings (apply waits for next_apply)
//
// Runs only when a devnet is up (INDEXER_URL set); otherwise it skips.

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

(indexerUrl ? describe : describe.skip)("Grant account on a Yaci devnet", () => {
  it("pays only inside the funder's rules, changes team only after the delay, refunds on close", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    const funder = await newWallet(provider, ["10", "1000", "1000"]);
    const lead = await newWallet(provider, ["10", "100"]);
    const operator = await newWallet(provider, ["10", "100"]);
    const payee = await newWallet(provider, []);
    const second = await newWallet(provider, []);
    const leadKey = keyHashOf(lead.address);

    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: funder.words,
      },
      provider,
    );
    const input = { provider, network };
    const lovelaceAt = async (address: string) =>
      (await provider.fetchAddressUTxOs(address)).reduce(
        (n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
        0n,
      );

    // The protocol: 2 ADA per grant plus 1% of everything paid in, to the operator.
    const launched = await launchProtocol({
      ...input,
      wallet: operator.wallet,
      config: { feeAddress: operator.address, flatFee: 2n * ADA, feeBps: 100, paused: false },
    });
    await waitForTx(provider, await submit(launched.built));
    const protocol = launched.deployment;
    const operatorStart = await lovelaceAt(operator.address);

    // Open: team = the lead alone; rules = 20 ADA per payment, 30 ADA a week,
    // only the payee (and the lead's own change address) may receive.
    const { grant, txs } = await Grant.open({
      ...input,
      funder: funder.wallet,
      team: { members: [leadKey], threshold: 1 },
      rules: {
        perPaymentCap: Number(20n * ADA),
        periodMs: 7 * 24 * 3600 * 1000,
        periodCap: Number(30n * ADA),
        payees: [payee.address, lead.address],
      },
      applyDelay: 20_000,
      protocol,
      lovelace: 90n * ADA,
      submit: async (built) => {
        const hash = await submit(built);
        await waitForTx(provider, hash);
        return hash;
      },
    });

    expect(await grant.balance()).toBe(90n * ADA);
    // Opening paid 2 ADA + 1% of 90 ADA to the operator.
    expect(await lovelaceAt(operator.address)).toBe(operatorStart + 2_900_000n);
    // A top-up that skips the fee is refused by the deposit gate.
    expect(await refusalText(grant.fund(funder.wallet, 10n * ADA, { fee: 0n }))).toContain(grant.scripts.hashes.gate);
    // Top it up by 10 ADA. 1% is 0.1 ADA, paid as the 1 ADA minimum output.
    await waitForTx(provider, await submit(await grant.fund(funder.wallet, 10n * ADA)));
    const funded = await grant.balance();
    expect(funded).toBe(100n * ADA);
    expect(await lovelaceAt(operator.address)).toBe(operatorStart + 3_900_000n);

    const pay = (to: string, ada: bigint) =>
      grant.pay({ member: lead.wallet, signers: [leadKey], payee: to, lovelace: ada * ADA });

    // 1. Over the per-payment cap: rejected.
    expect(await refusalText(pay(payee.address, 25n))).toContain(grant.scripts.hashes.perPayment);
    // 2. To an address not on the list: rejected.
    expect(await refusalText(pay(funder.address, 5n))).toContain(grant.scripts.hashes.payees);
    // 3. Inside the rules: paid.
    await waitForTx(provider, await submit(await pay(payee.address, 15n)));
    expect(await grant.balance()).toBe(funded - 15n * ADA);
    // 4. Would take the week past 30 ADA (15 + 16): rejected.
    expect(await refusalText(pay(payee.address, 16n))).toContain(grant.scripts.hashes.perPeriod);
    // ...while 15 more (exactly 30 this week) is allowed.
    await waitForTx(provider, await submit(await pay(payee.address, 15n)));

    // 5. Team change: only after the delay.
    const proposal = await grant.proposeTeam(funder.wallet, {
      members: [leadKey, keyHashOf(second.address)],
      threshold: 2,
    });
    await waitForTx(provider, await submit(proposal.built));
    await expect(grant.applyTeam(funder.wallet)).rejects.toThrow();
    await waitUntil(provider, proposal.applyAfter);
    await waitForTx(provider, await submit(await grant.applyTeam(funder.wallet)));
    expect(decodeTeamSettings(await grant.teamUtxo()).current.threshold).toBe(2);

    // The same refusal from the node itself: signed and submitted, it is rejected.
    const evaluator = refusalEvaluator(provider);
    const attacker = new Grant({ provider, network, evaluator, deployment: grant.deployment });
    const overCap = await attacker.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: 25n * ADA });
    expect(evaluator.last?.reason).toMatch(/failed/);
    const nodeSaid = await submit(overCap).then(() => "accepted", (e) => String((e as Error).message));
    expect(nodeSaid).toMatch(/ledger refused/);

    // And on chain for good: marked "a script fails", it lands in a block with
    // only the attacker's collateral taken. The grant is untouched.
    const held = await grant.balance();
    const payeeAfterPayments = await lovelaceAt(payee.address);
    const leadBefore = await lovelaceAt(lead.address);
    const attempt = await attacker.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: 25n * ADA });
    await attempt.sign();
    const invalidTx = await provider.submitTx(markInvalid(attempt.signedTx!));
    expect(invalidTx).toBe(attempt.txHash);
    for (let i = 0; i < 60 && (await lovelaceAt(lead.address)) === leadBefore; i++) await wait(1000);
    const collateralTaken = leadBefore - (await lovelaceAt(lead.address));
    expect(collateralTaken).toBeGreaterThan(0n);
    expect(collateralTaken).toBeLessThan(10n * ADA);
    expect(await grant.balance()).toBe(held);
    expect(await lovelaceAt(payee.address)).toBe(payeeAfterPayments);

    // 6. Close needs notice: refused while the team can still pay...
    expect(await refusalText(grant.close(funder.wallet))).toContain(grant.scripts.hashes.admin);
    // ...so the funder gives notice (an empty team, applied after the delay).
    const notice = await grant.giveNotice(funder.wallet);
    await waitForTx(provider, await submit(notice.built));
    await waitUntil(provider, notice.applyAfter);
    await waitForTx(provider, await submit(await grant.applyTeam(funder.wallet)));
    // A refund sent anywhere but the funder is refused...
    expect(await refusalText(grant.close(funder.wallet, { refundTo: lead.address }))).toContain(grant.scripts.hashes.admin);
    // ...and the real close burns the NFT and returns the remainder.
    const before = await provider.fetchAddressUTxOs(funder.address);
    const sum = (us: typeof before) =>
      us.reduce(
        (n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
        0n,
      );
    const remainder = await grant.balance();
    await waitForTx(provider, await submit(await grant.close(funder.wallet)));
    await expect(grant.walletUtxo()).rejects.toThrow();
    const gained = sum(await provider.fetchAddressUTxOs(funder.address)) - sum(before);
    // Remainder back, less the network fee, plus the four script deposits.
    expect(gained).toBeGreaterThan(remainder - 2n * ADA);
    // The public record: the grant rebuilt from its opening transaction alone.
    const reader = blockfrostReader(indexerUrl);
    const rebuilt = await Grant.fromChain({ provider, network }, reader, txs[2]!);
    expect(rebuilt.scripts.walletAddress).toBe(grant.scripts.walletAddress);
    const kinds = (await grantHistory(reader, rebuilt.where(), [invalidTx])).map((e) => e.kind);
    expect(kinds.join(" ")).toBe(["opened", "topped-up", "paid", "paid", "team-proposed", "team-applied", "refused", "notice-given", "notice-ended", "closed"].join(" "));

    // 7. Reclaim the reference-script and seed-holder deposits.
    await waitForTx(provider, await submit(await grant.reclaim(funder.wallet)));
    expect(await lovelaceAt(grant.scripts.holder)).toBe(0n);
  }, 900_000);
});
