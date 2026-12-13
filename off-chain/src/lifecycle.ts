import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type BuiltTx, MeshWallet, output, resolveScriptHash, TxBuilder } from "@meshsdk/core";

import { decodeTeamSettings, Grant, keyHashOf } from "./grant.js";
import { type ChainProvider, createWalletFromEnv, loadEnv, resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { launchProtocol, type ProtocolDeployment } from "./protocol.js";

// One grant's whole life on a public testnet, every step a real transaction:
//
//   npx tsx src/lifecycle.ts
//
// The funder is the MNEMONIC wallet (account 0). The team lead, a second
// member, the payee and the operator are accounts 1 to 4 of the same
// mnemonic, so no other secret is involved. Attempts the rules refuse are
// built too: they fail when the scripts are evaluated, before anything is
// signed, and the reason is recorded. Everything lands in
// ../deployments/<network>.json with explorer links.

const ADA = 1_000_000n;
const PROTOCOL_FILE = "grant-protocol.json";

type Step = { step: string; tx?: string; url?: string; refused?: string };

const env = loadEnv();
if (!env.ok) {
  console.error(`Missing: ${env.missing.join(", ")} (see .env.example)`);
  process.exit(1);
}
const { wallet: funder, provider } = await createWalletFromEnv(env.env);
const network = await resolveNetwork(env.env, provider);
const name = env.env.provider.kind === "yaci" ? "devnet" : env.env.network;
const explorer = (tx: string) =>
  name === "devnet" ? undefined : `https://${name === "mainnet" ? "" : `${name}.`}cexplorer.io/tx/${tx}`;

const account = async (accountIndex: number) => {
  const wallet = new MeshWallet({
    networkId: env.env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.env.mnemonic },
    accountIndex,
  });
  await wallet.init();
  return { wallet, address: await wallet.getChangeAddress() };
};
const funderAddress = await funder.getChangeAddress();
const APPLY_DELAY_MS = name === "devnet" ? 20_000 : 5 * 60_000;
if (name === "devnet" && "addressTopup" in provider) {
  // A fresh devnet: fund the funder from its faucet.
  await provider.addressTopup(funderAddress, "1000");
  await new Promise((r) => setTimeout(r, 3000));
}
const lead = await account(1);
const second = await account(2);
const payee = await account(3);
const operator = await account(4);

const log: Step[] = [];
const outFile = `../deployments/${name}.json`;
const save = () => {
  mkdirSync("../deployments", { recursive: true });
  writeFileSync(outFile, `${JSON.stringify({ network: name, steps: log }, null, 2)}\n`);
};

async function run(step: string, built: BuiltTx | Promise<BuiltTx>, waitAt?: string): Promise<string> {
  const tx = await built;
  await tx.sign();
  await tx.submit();
  console.log(`${step}: ${tx.txHash}`);
  await waitForTx(provider as ChainProvider, tx.txHash, waitAt, 600_000);
  // A public indexer can show the tx before it shows the grant's new state;
  // building the next attempt on the old state would test the wrong thing.
  if (name !== "devnet") await new Promise((r) => setTimeout(r, 30_000));
  log.push({ step, tx: tx.txHash, url: explorer(tx.txHash) });
  save();
  return tx.txHash;
}

let scriptNames = new Map<string, string>();

/** The refusal in one line, naming the script that failed when there is one. */
function explain(e: unknown): string {
  const text = [e, (e as { cause?: unknown })?.cause]
    .map((x) => `${(x as Error)?.message ?? ""} ${JSON.stringify(x ?? {})}`)
    .join(" ");
  const hash = /([0-9a-f]{56})/.exec(text.replace(/script: /g, " "))?.[1];
  const first = String((e as Error).message ?? e).split("\n")[0]!.slice(0, 200);
  const named = hash ? scriptNames.get(hash) : undefined;
  return named ? `${named} failed` : first;
}

async function refused(step: string, attempt: () => Promise<unknown>): Promise<void> {
  try {
    await attempt();
  } catch (e) {
    const reason = explain(e);
    console.log(`${step}: refused (${reason})`);
    log.push({ step, refused: reason });
    save();
    return;
  }
  throw new Error(`${step} was accepted; the rules should have refused it`);
}

// 0. Gas money for the team lead (pays its payments' fees) and the operator.
await run(
  "Fund the team lead and the operator for network fees",
  new TxBuilder({ network, provider }).build(
    [
      output({ address: lead.address, value: { lovelace: 20n * ADA } }),
      output({ address: operator.address, value: { lovelace: 10n * ADA } }),
    ],
    { payer: funder },
  ),
  funderAddress,
);

// 1. The protocol: 2 ADA per grant and 1% of every lovelace paid in.
let protocol: ProtocolDeployment;
if (existsSync(PROTOCOL_FILE) && name !== "devnet") {
  protocol = JSON.parse(readFileSync(PROTOCOL_FILE, "utf-8"));
} else {
  const launched = await launchProtocol({
    provider,
    network,
    wallet: operator.wallet,
    config: { feeAddress: operator.address, flatFee: 2n * ADA, feeBps: 100, paused: false },
  });
  await run("Operator launches the protocol settings (2 ADA + 1%)", launched.built, operator.address);
  protocol = launched.deployment;
  if (name !== "devnet") writeFileSync(PROTOCOL_FILE, `${JSON.stringify(protocol, null, 2)}\n`);
}

// 2. Open: 90 ADA for a team of one, 20 ADA a payment, 30 ADA a week, one payee.
const opening = ["Open: team settings, guard registration, wallet seed", "Open: reference scripts", "Open: mint the grant account (fee paid)"];
const { grant } = await Grant.open({
  provider,
  network,
  funder,
  team: { members: [keyHashOf(lead.address)], threshold: 1 },
  rules: { perPaymentCap: 20_000_000, periodMs: 604_800_000, periodCap: 30_000_000, payees: [payee.address, lead.address] },
  applyDelay: APPLY_DELAY_MS,
  protocol,
  lovelace: 90n * ADA,
  submit: (built) => run(opening.shift()!, built, funderAddress),
});
const leadKey = keyHashOf(lead.address);
{
  const s = grant.scripts;
  const hash = (x: { code: string }) => resolveScriptHash(x.code, "V3");
  scriptNames = new Map([
    [hash(s.admin), "grant_guard (admin)"],
    [s.hashes.gate, "grant_guard (deposit gate)"],
    [s.hashes.perPayment, "lovelace_spending_limit"],
    [s.hashes.perPeriod, "lovelace_spending_period_limit"],
    [s.hashes.payees, "full_recipient_allow_list"],
    [s.walletHash, "smart_wallet"],
  ]);
}

// 3. Top up, then the payments the rules allow and the ones they refuse.
await refused("Top up without the protocol fee", () => grant.fund(funder, 10n * ADA, { fee: 0n }));
await run("Top up 10 ADA (fee paid)", grant.fund(funder, 10n * ADA), funderAddress);
await refused("Pay 25 ADA (over the 20 ADA per-payment cap)", () =>
  grant.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: 25n * ADA }),
);
await refused("Pay 5 ADA to an address not on the payee list", () =>
  grant.pay({ member: lead.wallet, signers: [leadKey], payee: second.address, lovelace: 5n * ADA }),
);
await refused("Pay without a team signature", () =>
  grant.pay({ member: lead.wallet, signers: [], payee: payee.address, lovelace: 5n * ADA }),
);
await run("Pay 15 ADA to the payee", grant.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: 15n * ADA }), lead.address);
await refused("Pay 16 ADA more this week (over the 30 ADA weekly cap)", () =>
  grant.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: 16n * ADA }),
);
await run("Pay 15 ADA to the payee (weekly cap reached)", grant.pay({ member: lead.wallet, signers: [leadKey], payee: payee.address, lovelace: 15n * ADA }), lead.address);

// 4. A team change: proposed now, applicable only after the delay.
const proposed = await grant.proposeTeam(funder, { members: [leadKey, keyHashOf(second.address)], threshold: 2 });
await run(`Funder proposes a two-of-two team (${APPLY_DELAY_MS / 1000} s delay)`, proposed.built, funderAddress);
await refused("Apply the team change before the delay", () => grant.applyTeam(funder));
await waitUntil(provider as ChainProvider, proposed.applyAfter + 1000);
await run("Apply the team change after the delay", grant.applyTeam(funder), funderAddress);
const team = decodeTeamSettings(await grant.teamUtxo()).current;
if (team.threshold !== 2) throw new Error("team change did not apply");

// 5. Close needs notice: refused while the team can still pay. The funder
// gives notice (an empty team), the team pays once more during it, and the
// close goes through only after the notice has applied.
await refused("Close without notice (the team can still pay)", () => grant.close(funder));
const notice = await grant.giveNotice(funder);
await run(`Funder gives notice to close (${APPLY_DELAY_MS / 1000} s)`, notice.built, funderAddress);
await waitUntil(provider as ChainProvider, notice.applyAfter + 1000);
await run("Notice over: the team is emptied", grant.applyTeam(funder), funderAddress);
await refused("Close with the refund sent to the team lead", () => grant.close(funder, { refundTo: lead.address }));
await run("Close: everything left returns to the funder", grant.close(funder), funderAddress);
await run("Reclaim the reference-script deposits", grant.reclaim(funder), funderAddress);

console.log(`\nWrote ${outFile} (${log.length} steps).`);
