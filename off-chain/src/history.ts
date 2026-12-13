import type { GrantDeployment } from "./grant.js";

// Reading a grant back from the chain alone, for the public audit page: its
// deployment from the opening transaction's metadata, then every transaction
// that touched the account or its team. Two backends: Koios (the public
// default) and any Blockfrost-compatible API (Blockfrost, Demeter, the Yaci
// devnet). Plain fetch, so it runs in a browser as it does in Node.

/** Metadata label of the grant record written at opening. */
export const GRANT_METADATA_LABEL = 7182;

const CHUNK = 64;

/** A deployment as transaction metadata: JSON cut into 64-byte strings. */
export function grantRecord(d: GrantDeployment): { v: number; d: string[] } {
  const json = JSON.stringify(d);
  const chunks: string[] = [];
  let rest = json;
  while (rest.length > 0) {
    // Cut by bytes: payee addresses are ASCII, but stay safe for any text.
    let n = Math.min(CHUNK, rest.length);
    while (new TextEncoder().encode(rest.slice(0, n)).length > CHUNK) n--;
    chunks.push(rest.slice(0, n));
    rest = rest.slice(n);
  }
  return { v: 1, d: chunks };
}

export function parseGrantRecord(value: unknown): GrantDeployment | null {
  const v = value as { v?: number; d?: unknown };
  if (!v || v.v !== 1 || !Array.isArray(v.d) || !v.d.every((s) => typeof s === "string")) return null;
  try {
    return JSON.parse((v.d as string[]).join("")) as GrantDeployment;
  } catch {
    return null;
  }
}

export type TxSide = {
  address: string;
  lovelace: bigint;
  units: string[];
  /** Quantities of the native assets, by unit (policy id + asset name). */
  assets?: Record<string, bigint>;
  datum?: string;
};

/** How much of `unit` a side holds: "lovelace", or a native asset. */
export const amountOf = (s: TxSide, unit: string): bigint => (unit === "lovelace" ? s.lovelace : (s.assets?.[unit] ?? 0n));

export type TxView = {
  hash: string;
  /** POSIX seconds. */
  time: number;
  /** Block height and position in the block: the chain's order. */
  block: number;
  index: number;
  /** false: a script failed, only the collateral was taken. */
  valid: boolean;
  inputs: TxSide[];
  outputs: TxSide[];
};

export interface ChainReader {
  /** Hashes of transactions touching `address`, oldest first. */
  addressTxs(address: string): Promise<string[]>;
  tx(hash: string): Promise<TxView>;
  metadata(hash: string): Promise<Record<string, unknown>>;
}

const sumLovelace = (amount: { unit: string; quantity: string }[] | null) =>
  BigInt((amount ?? []).find((a) => a.unit === "lovelace")?.quantity ?? "0");

/** A Blockfrost-compatible API: Blockfrost (with its project id), Demeter, Yaci Store. */
export function blockfrostReader(baseUrl: string, projectId?: string): ChainReader {
  const base = baseUrl.replace(/\/$/, "");
  // biome-ignore lint: JSON from the API
  const get = async (path: string): Promise<any> => {
    const r = await fetch(`${base}/${path}`, { headers: projectId ? { project_id: projectId } : {} });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  };
  type BfSide = { address: string; amount: { unit: string; quantity: string }[] | null; collateral?: boolean; inline_datum?: string | null };
  const side = (s: BfSide): TxSide => {
    const assets = (s.amount ?? []).filter((a) => a.unit !== "lovelace");
    return {
      address: s.address,
      lovelace: sumLovelace(s.amount),
      units: assets.map((a) => a.unit),
      assets: Object.fromEntries(assets.map((a) => [a.unit, BigInt(a.quantity)])),
      datum: s.inline_datum ?? undefined,
    };
  };
  return {
    async addressTxs(address) {
      const out: string[] = [];
      for (let page = 1; page < 50; page++) {
        const rows = ((await get(`addresses/${address}/transactions?order=asc&count=100&page=${page}`)) ?? []) as { tx_hash: string }[];
        out.push(...rows.map((r) => r.tx_hash));
        if (rows.length < 100) break;
      }
      return [...new Set(out)];
    },
    async tx(hash) {
      const [info, utxos] = await Promise.all([get(`txs/${hash}`), get(`txs/${hash}/utxos`)]);
      if (!info || !utxos) throw new Error(`tx ${hash} not found`);
      return {
        hash,
        time: Number(info.block_time ?? 0),
        block: Number(info.block_height),
        index: Number(info.index ?? 0),
        // Blockfrost says valid_contract: false; Yaci Store says invalid: true.
        valid: info.valid_contract !== false && info.invalid !== true,
        inputs: (utxos.inputs as BfSide[]).filter((i) => !i.collateral).map(side),
        outputs: (utxos.outputs as BfSide[]).filter((o) => !o.collateral).map(side),
      };
    },
    async metadata(hash) {
      const rows = ((await get(`txs/${hash}/metadata`)) ?? []) as { label: string; json_metadata: unknown }[];
      return Object.fromEntries(rows.map((r) => [String(r.label), r.json_metadata]));
    },
  };
}

/** Koios (public tier without a token). `network`: preprod, preview or mainnet. */
export function koiosReader(network: string, token?: string, baseUrl?: string): ChainReader {
  const host = network === "mainnet" ? "api" : network;
  // A browser goes through a same-origin proxy (`baseUrl`): Koios answers the
  // CORS preflight but sends no CORS header on the response itself.
  const base = baseUrl ?? `https://${host}.koios.rest/api/v1`;
  // biome-ignore lint: JSON from the API
  const post = async (path: string, body: unknown): Promise<any> => {
    const r = await fetch(`${base}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  };
  type KSide = {
    payment_addr: { bech32: string };
    value: string;
    asset_list?: { policy_id: string; asset_name: string | null; quantity?: string }[] | null;
    inline_datum?: { bytes: string | null; value?: unknown } | null;
  };
  const side = (s: KSide): TxSide => ({
    address: s.payment_addr.bech32,
    lovelace: BigInt(s.value),
    units: (s.asset_list ?? []).map((a) => a.policy_id + (a.asset_name ?? "")),
    assets: Object.fromEntries((s.asset_list ?? []).map((a) => [a.policy_id + (a.asset_name ?? ""), BigInt(a.quantity ?? "0")])),
    // Koios sends some inline datums as JSON only (bytes null): encode them back.
    datum: s.inline_datum?.bytes ?? (s.inline_datum?.value ? dataJsonToCbor(s.inline_datum.value) : undefined),
  });
  const cache = new Map<string, Promise<Record<string, unknown>>>();
  const info = (hash: string) => {
    if (!cache.has(hash)) {
      cache.set(
        hash,
        post("tx_info", { _tx_hashes: [hash], _inputs: true, _metadata: true, _assets: true, _withdrawals: false, _certs: false, _scripts: true, _bytecode: false })
          .then((rows: Record<string, unknown>[]) => {
            if (!rows[0]) throw new Error(`tx ${hash} not found`);
            return rows[0];
          }),
      );
    }
    return cache.get(hash)!;
  };
  return {
    async addressTxs(address) {
      const rows = (await post("address_txs", { _addresses: [address] })) as { tx_hash: string; block_time: number }[];
      return [...rows].sort((a, b) => a.block_time - b.block_time).map((r) => r.tx_hash);
    },
    async tx(hash) {
      const t = (await info(hash)) as {
        block_time?: number;
        tx_timestamp?: number;
        block_height: number;
        tx_block_index?: number;
        valid_contract?: boolean;
        inputs: KSide[];
        outputs: KSide[];
      };
      return {
        hash,
        time: Number(t.tx_timestamp ?? t.block_time ?? 0),
        block: Number(t.block_height),
        index: Number(t.tx_block_index ?? 0),
        valid: t.valid_contract !== false,
        inputs: t.inputs.map(side),
        outputs: t.outputs.map(side),
      };
    },
    async metadata(hash) {
      return (((await info(hash)) as { metadata?: Record<string, unknown> }).metadata ?? {}) as Record<string, unknown>;
    },
  };
}

/** The deployment a grant's opening transaction recorded, or null. */
export async function readGrantRecord(reader: ChainReader, mintTx: string): Promise<GrantDeployment | null> {
  const meta = await reader.metadata(mintTx);
  return parseGrantRecord(meta[String(GRANT_METADATA_LABEL)]);
}

// Amounts are in the grant's unit (`amount`, `balance`, `refunded`, and the
// tranche figures): lovelace for an ADA grant, the asset's base units for a
// stablecoin grant. `lovelace` and `fee` are always lovelace; `assetFee` is
// the fee paid in a stablecoin grant's asset (0 for ADA).
export type GrantEvent =
  | { kind: "opened"; tx: string; time: number; amount: bigint; lovelace: bigint; fee: bigint; assetFee: bigint }
  | { kind: "topped-up"; tx: string; time: number; amount: bigint; lovelace: bigint; fee: bigint; assetFee: bigint }
  | { kind: "paid"; tx: string; time: number; amount: bigint; lovelace: bigint; to: string; balance: bigint }
  | { kind: "refused"; tx: string; time: number }
  | { kind: "team-proposed"; tx: string; time: number }
  | { kind: "team-applied"; tx: string; time: number }
  /** Notice to close: the funder proposed an empty team; it applies after the delay. */
  | { kind: "notice-given"; tx: string; time: number }
  /** The notice took effect: the team can sign nothing, and the funder may close. */
  | { kind: "notice-ended"; tx: string; time: number }
  /** The funder announced that, after the delay, only `locked` stays held back. */
  | { kind: "release-proposed"; tx: string; time: number; locked: bigint; releasing: bigint }
  /** A release took effect: `released` became spendable; `locked` remains. */
  | { kind: "released"; tx: string; time: number; locked: bigint; released: bigint }
  | { kind: "closed"; tx: string; time: number; refunded: bigint; lovelace: bigint; to: string };

/**
 * Every event of a grant, in chain order, from the transactions that touched
 * its account and its team Settings. Pass `refused` (hashes of transactions
 * that landed with is_valid = false) to include them: an invalid transaction
 * moves only its collateral, so indexers do not list it under the account.
 */
export async function grantHistory(
  reader: ChainReader,
  where: {
    walletAddress: string;
    walletUnit: string;
    teamAddress: string;
    teamUnit: string;
    feeAddress: string;
    refundAddress: string;
    releaseAddress?: string | null;
    releaseUnit?: string | null;
    /** What the budget counts: "lovelace" (the default) or a stablecoin's unit. */
    unit?: string;
  },
  refused: string[] = [],
): Promise<GrantEvent[]> {
  const [walletTxs, teamTxs, releaseTxs] = await Promise.all([
    reader.addressTxs(where.walletAddress),
    reader.addressTxs(where.teamAddress),
    where.releaseAddress ? reader.addressTxs(where.releaseAddress) : Promise.resolve([] as string[]),
  ]);
  const hashes = [...new Set([...walletTxs, ...teamTxs, ...releaseTxs, ...refused])];
  const refusedSet = new Set(refused);
  // An indexer can list a transaction before it can describe it (just
  // submitted, or still being indexed): leave it for the next read.
  const read = await Promise.all(hashes.map((h) => reader.tx(h).catch(() => null)));
  const txs = read.filter((t): t is TxView => t !== null).sort((a, b) => a.block - b.block || a.index - b.index);
  const events: GrantEvent[] = [];
  const unit = where.unit ?? "lovelace";
  const isAccount = (s: TxSide) => s.address === where.walletAddress && s.units.includes(where.walletUnit);
  const isTeam = (s: TxSide) => s.address === where.teamAddress && s.units.includes(where.teamUnit);
  const isRelease = (s: TxSide) =>
    !!where.releaseAddress && s.address === where.releaseAddress && !!where.releaseUnit && s.units.includes(where.releaseUnit);
  for (const t of txs) {
    const base = { tx: t.hash, time: t.time };
    // Koios reports no validity flag; an invalid transaction there shows only
    // its collateral. A hash the caller names as refused that moved nothing
    // of the grant's is that refusal.
    const named = refusedSet.has(t.hash) && !t.inputs.some(isAccount) && !t.outputs.some(isAccount);
    if (!t.valid || named) {
      events.push({ kind: "refused", ...base });
      continue;
    }
    const sum = (sides: TxSide[], u: string) => sides.reduce((n, s) => n + amountOf(s, u), 0n);
    const accountIn = t.inputs.filter(isAccount);
    const accountOut = t.outputs.filter(isAccount);
    const before = sum(accountIn, unit);
    const after = sum(accountOut, unit);
    const lovelaceBefore = sum(accountIn, "lovelace");
    const lovelaceAfter = sum(accountOut, "lovelace");
    const toFee = t.outputs.filter((s) => s.address === where.feeAddress);
    const fee = sum(toFee, "lovelace");
    const assetFee = unit === "lovelace" ? 0n : sum(toFee, unit);
    const hadAccount = accountIn.length > 0;
    const hasAccount = accountOut.length > 0;
    if (!hadAccount && hasAccount) events.push({ kind: "opened", ...base, amount: after, lovelace: lovelaceAfter, fee, assetFee });
    else if (hadAccount && !hasAccount) {
      const toRefund = t.outputs.filter((s) => s.address === where.refundAddress);
      // grant_guard admits a close only with the whole balance refunded. An
      // account consumed without that refund is an invalid transaction whose
      // indexer did not flag it (Yaci Store lists its inputs, not its outputs).
      if (sum(toRefund, unit) >= before && sum(toRefund, "lovelace") >= lovelaceBefore) {
        events.push({ kind: "closed", ...base, refunded: before, lovelace: lovelaceBefore, to: where.refundAddress });
      } else events.push({ kind: "refused", ...base });
    } else if (hadAccount && (after > before || (after === before && lovelaceAfter > lovelaceBefore))) {
      events.push({ kind: "topped-up", ...base, amount: after - before, lovelace: lovelaceAfter - lovelaceBefore, fee, assetFee });
    } else if (hadAccount && (after < before || (after === before && lovelaceAfter < lovelaceBefore))) {
      const spent = before - after;
      const others = t.outputs.filter((s) => s.address !== where.walletAddress);
      const payout = others.find((s) => spent > 0n && amountOf(s, unit) === spent) ?? others[0];
      events.push({ kind: "paid", ...base, amount: spent, lovelace: lovelaceBefore - lovelaceAfter, to: payout?.address ?? "", balance: after });
    }
    const teamIn = t.inputs.some(isTeam);
    const teamOut = t.outputs.find(isTeam);
    if (teamIn && teamOut?.datum) {
      // SettingsDatum = Constr 0 [current, next: Option, nextApply: Option]:
      // a proposal leaves `next` as Some (d8799f...), an apply clears it.
      const team = readTeamSettings(teamOut.datum);
      if (team?.next) events.push({ kind: team.next.frozen ? "notice-given" : "team-proposed", ...base });
      else if (team) events.push({ kind: team.current.frozen ? "notice-ended" : "team-applied", ...base });
      else events.push({ kind: pendingIn(teamOut.datum) ? "team-proposed" : "team-applied", ...base });
    }
    const releaseIn = t.inputs.find(isRelease);
    const releaseOut = t.outputs.find(isRelease);
    if (releaseIn?.datum && releaseOut?.datum) {
      const before = readTranches(releaseIn.datum);
      const after = readTranches(releaseOut.datum);
      if (before && after) {
        if (after.next !== null) {
          events.push({ kind: "release-proposed", ...base, locked: after.next, releasing: after.locked - after.next });
        } else {
          events.push({ kind: "released", ...base, locked: after.locked, released: before.locked - after.locked });
        }
      }
    }
  }
  return events;
}

/**
 * Plutus data in the detailed JSON schema (`{constructor, fields}`, `{int}`,
 * `{bytes}`, `{list}`, `{map}`) as CBOR hex, in the usual Plutus encoding:
 * non-empty lists indefinite-length, empty ones definite.
 */
export function dataJsonToCbor(d: unknown): string {
  const head = (major: number, n: bigint): string => {
    const m = major << 5;
    const hex = (v: bigint, bytes: number) => v.toString(16).padStart(bytes * 2, "0");
    if (n < 24n) return hex(BigInt(m) + n, 1);
    if (n < 0x100n) return hex(BigInt(m + 24), 1) + hex(n, 1);
    if (n < 0x10000n) return hex(BigInt(m + 25), 1) + hex(n, 2);
    if (n < 0x100000000n) return hex(BigInt(m + 26), 1) + hex(n, 4);
    return hex(BigInt(m + 27), 1) + hex(n, 8);
  };
  const list = (items: unknown[]) => (items.length === 0 ? "80" : "9f" + items.map(dataJsonToCbor).join("") + "ff");
  const o = d as Record<string, unknown>;
  if (Object.hasOwn(o, "constructor")) {
    const key: string = "constructor"; // not Object.prototype.constructor
    const c = BigInt(o[key] as number);
    const fields = list(o.fields as unknown[]);
    if (c < 7n) return "d8" + (121n + c).toString(16) + fields;
    if (c < 128n) return head(6, 1280n + c - 7n) + fields;
    return "d866" + "82" + head(0, c) + fields;
  }
  if (Object.hasOwn(o, "int")) {
    const n = BigInt(o.int as number | string);
    return n >= 0n ? head(0, n) : head(1, -n - 1n);
  }
  if (Object.hasOwn(o, "bytes")) {
    const b = o.bytes as string;
    if (b.length <= 128) return head(2, BigInt(b.length / 2)) + b;
    return "5f" + (b.match(/.{1,128}/g) ?? []).map((c) => head(2, BigInt(c.length / 2)) + c).join("") + "ff";
  }
  if (Object.hasOwn(o, "list")) return list(o.list as unknown[]);
  if (Object.hasOwn(o, "map")) {
    const entries = o.map as { k: unknown; v: unknown }[];
    return head(5, BigInt(entries.length)) + entries.map((e) => dataJsonToCbor(e.k) + dataJsonToCbor(e.v)).join("");
  }
  throw new Error("Not Plutus data JSON");
}

/** Plutus data decoded from CBOR hex, in the detailed JSON schema. */
export type PlutusData =
  | { constructor: number; fields: PlutusData[] }
  | { int: bigint }
  | { bytes: string }
  | { list: PlutusData[] }
  | { map: { k: PlutusData; v: PlutusData }[] };

/** Decode Plutus data from CBOR hex (the subset the chain uses for datums). */
export function decodePlutusData(hex: string): PlutusData {
  let i = 0;
  const byte = () => parseInt(hex.slice(i, (i += 2)), 16);
  const arg = (info: number): bigint => {
    if (info < 24) return BigInt(info);
    const n = { 24: 1, 25: 2, 26: 4, 27: 8 }[info];
    if (!n) throw new Error("unsupported CBOR length");
    return BigInt("0x" + hex.slice(i, (i += n * 2)));
  };
  const items = (info: number): PlutusData[] => {
    const out: PlutusData[] = [];
    if (info === 31) {
      while (hex.slice(i, i + 2) !== "ff") out.push(item());
      i += 2;
    } else for (let n = arg(info); n > 0n; n--) out.push(item());
    return out;
  };
  const item = (): PlutusData => {
    const head = byte();
    const major = head >> 5;
    const info = head & 0x1f;
    switch (major) {
      case 0:
        return { int: arg(info) };
      case 1:
        return { int: -arg(info) - 1n };
      case 2: {
        if (info === 31) {
          let b = "";
          while (hex.slice(i, i + 2) !== "ff") {
            const c = item() as { bytes: string };
            b += c.bytes;
          }
          i += 2;
          return { bytes: b };
        }
        const n = Number(arg(info));
        return { bytes: hex.slice(i, (i += n * 2)) };
      }
      case 4:
        return { list: items(info) };
      case 5: {
        const entries: { k: PlutusData; v: PlutusData }[] = [];
        for (let n = arg(info); n > 0n; n--) entries.push({ k: item(), v: item() });
        return { map: entries };
      }
      case 6: {
        const tag = Number(arg(info));
        const inner = item();
        if (tag >= 121 && tag <= 127) return { constructor: tag - 121, fields: (inner as { list: PlutusData[] }).list };
        if (tag >= 1280 && tag <= 1400) return { constructor: tag - 1280 + 7, fields: (inner as { list: PlutusData[] }).list };
        if (tag === 102) {
          const [c, f] = (inner as { list: PlutusData[] }).list as [{ int: bigint }, { list: PlutusData[] }];
          return { constructor: Number(c.int), fields: f.list };
        }
        throw new Error(`unsupported CBOR tag ${tag}`);
      }
      default:
        throw new Error("not Plutus data");
    }
  };
  return item();
}

/** A team Settings datum: is the current team (and any proposed one) empty? */
export function readTeamSettings(datumHex: string): { current: { frozen: boolean }; next: { frozen: boolean } | null } | null {
  try {
    const d = decodePlutusData(datumHex) as { constructor: number; fields: PlutusData[] };
    const frozen = (cfg: PlutusData) => ((cfg as { fields: PlutusData[] }).fields[0] as { list: PlutusData[] }).list.length === 0;
    const [current, next] = d.fields as [PlutusData, { constructor: number; fields: PlutusData[] }];
    return { current: { frozen: frozen(current) }, next: next.constructor === 0 ? { frozen: frozen(next.fields[0]!) } : null };
  } catch {
    return null;
  }
}

/** Does a SettingsDatum (CBOR hex) hold a pending change? Its last field is Some/None. */
function pendingIn(datumHex: string): boolean {
  // None is d87a80 (Constr 1 []); the datum ends with nextApply then the array end.
  const body = datumHex.endsWith("ff") ? datumHex.slice(0, -2) : datumHex;
  return !body.endsWith("d87a80");
}

/**
 * The release Settings datum, `Constr 0 [Tranches{locked}, next: Option<Tranches>, ...]`,
 * read straight from its CBOR hex: what is locked now, and the announced value.
 */
export function readTranches(datumHex: string): { locked: bigint; next: bigint | null } | null {
  let i = 0;
  const take = (hex: string) => {
    if (!datumHex.startsWith(hex, i)) throw new Error("unexpected");
    i += hex.length;
  };
  const uint = (): bigint => {
    const head = parseInt(datumHex.slice(i, i + 2), 16);
    i += 2;
    if (head >> 5 !== 0) throw new Error("not an unsigned int");
    const info = head & 0x1f;
    if (info < 24) return BigInt(info);
    const bytes = { 24: 1, 25: 2, 26: 4, 27: 8 }[info];
    if (!bytes) throw new Error("bad int");
    const v = BigInt("0x" + datumHex.slice(i, i + bytes * 2));
    i += bytes * 2;
    return v;
  };
  const tranche = (): bigint => {
    take("d8799f");
    const v = uint();
    take("ff");
    return v;
  };
  try {
    take("d8799f");
    const locked = tranche();
    let next: bigint | null = null;
    if (datumHex.startsWith("d8799f", i)) {
      take("d8799f");
      next = tranche();
      take("ff");
    } else take("d87a80");
    return { locked, next };
  } catch {
    return null;
  }
}
