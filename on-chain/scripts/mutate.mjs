#!/usr/bin/env node
// Mutation testing for the on-chain code, with no dependencies.
//
// I make one small change (a mutant) at a time to the validator and library
// sources, run `aiken check`, and record whether the tests notice:
//
//   killed     the mutant compiles and at least one test fails
//   survived   the mutant compiles and every test still passes
//   stillborn  the mutant does not compile (counted apart, never as a kill)
//
// Mutants run in throwaway copies of this folder, one per worker, and each
// mutated file is put back after every mutant (in a finally block), so the
// real sources are never written. At the end I check their hashes anyway.
//
// Usage (from on-chain/):
//   node scripts/mutate.mjs                  run every mutant, write MUTATION.md
//   node scripts/mutate.mjs --list           print the mutants, run nothing
//   node scripts/mutate.mjs --only grant.ak  only files whose path contains this
//   node scripts/mutate.mjs --jobs 4         parallel workers (default 3)
//   node scripts/mutate.mjs --out FILE       report path (default MUTATION.md)
//
// Notes for survivors (why one is equivalent, say) live in
// scripts/mutation-notes.json, keyed by "file | source line | mutation".

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SEED = "42";
const TIMEOUT_MS = 180_000;

// ---------------------------------------------------------------- arguments

function parseArgs(argv) {
  const opts = { list: false, only: null, jobs: 3, out: join(root, "MUTATION.md") };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--list") opts.list = true;
    else if (a === "--only") opts.only = argv[++i];
    else if (a === "--jobs") opts.jobs = Math.max(1, Number(argv[++i]) || 1);
    else if (a === "--out") opts.out = resolve(argv[++i]);
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

// ---------------------------------------------------------------- sources

/** The files I mutate: validators (not tests) and lib modules. */
export function sourceFiles(dir = root) {
  const pick = (sub) => {
    const full = join(dir, sub);
    if (!existsSync(full)) return [];
    return readdirSync(full, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith(".ak") && !f.endsWith(".test.ak"))
      .map((f) => join(sub, f))
      .sort();
  };
  return [...pick("validators"), ...pick("lib")];
}

/**
 * Mark every offset that is code I may mutate: not a comment, not a string,
 * not a `use` line, and not inside a `test` block.
 */
export function codeMask(src) {
  const mask = new Array(src.length).fill(true);
  let i = 0;
  while (i < src.length) {
    if (src.startsWith("//", i)) {
      while (i < src.length && src[i] !== "\n") mask[i++] = false;
    } else if (src[i] === '"') {
      mask[i++] = false;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === "\\") mask[i++] = false;
        mask[i++] = false;
      }
      if (i < src.length) mask[i++] = false;
    } else {
      i++;
    }
  }
  // `use` lines (they can span several lines inside braces) and test blocks.
  const lineStarts = [0];
  for (let k = 0; k < src.length; k++) if (src[k] === "\n") lineStarts.push(k + 1);
  for (const start of lineStarts) {
    const rest = src.slice(start);
    const isUse = /^use\s/.test(rest);
    const isTest = /^test\s/.test(rest);
    if (!isUse && !isTest) continue;
    let end;
    if (isUse) {
      const nl = src.indexOf("\n", start);
      const brace = src.indexOf("{", start);
      end = brace !== -1 && (nl === -1 || brace < nl) ? matchBrace(src, mask, brace) + 1 : nl === -1 ? src.length : nl;
    } else {
      end = matchBrace(src, mask, src.indexOf("{", start)) + 1;
    }
    for (let k = start; k < end; k++) mask[k] = false;
  }
  return mask;
}

/** Offset of the brace that closes the one at `open` (code braces only). */
export function matchBrace(src, mask, open) {
  let depth = 0;
  for (let k = open; k < src.length; k++) {
    if (!mask[k]) continue;
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return k;
  }
  throw new Error(`unbalanced brace at offset ${open}`);
}

function lineOf(src, offset) {
  let line = 1;
  for (let k = 0; k < offset; k++) if (src[k] === "\n") line++;
  return line;
}

function lineText(src, offset) {
  const s = src.lastIndexOf("\n", offset - 1) + 1;
  const e = src.indexOf("\n", offset);
  return src.slice(s, e === -1 ? src.length : e).trim();
}

// ---------------------------------------------------------------- operators

// Token swaps. Each needs a space on both sides, which is how `aiken fmt`
// writes binary operators, so `->`, `|>` and generics like `Option<a>` are
// never touched.
const SWAPS = [
  { op: "relational", from: ">=", to: [">"] },
  { op: "relational", from: "<=", to: ["<"] },
  { op: "relational", from: ">", to: [">="] },
  { op: "relational", from: "<", to: ["<="] },
  { op: "equality", from: "==", to: ["!="] },
  { op: "equality", from: "!=", to: ["=="] },
  { op: "logical", from: "&&", to: ["||"] },
  { op: "logical", from: "||", to: ["&&"] },
  { op: "arithmetic", from: "+", to: ["-"] },
  { op: "arithmetic", from: "-", to: ["+"] },
  { op: "arithmetic", from: "*", to: ["/"] },
  { op: "arithmetic", from: "/", to: ["*"] },
];

const HANDLERS = new Set(["spend", "mint", "withdraw", "publish", "vote", "propose"]);

/** Every mutant of one source file: { offset, length, replacement, op, desc }. */
export function mutantsOf(src) {
  const mask = codeMask(src);
  const inCode = (s, len) => {
    for (let k = s; k < s + len; k++) if (!mask[k]) return false;
    return true;
  };
  const out = [];
  // Token mutants must lie wholly in code. Clause and body mutants replace a
  // span that may hold comments, so only their first character is checked.
  const add = (offset, length, replacement, op, desc, span = false) => {
    if (inCode(offset, span ? 1 : length)) out.push({ offset, length, replacement, op, desc });
  };

  for (const { op, from, to } of SWAPS) {
    const re = new RegExp(`(?<= )${from.replace(/[|*+?/\\]/g, "\\$&")}(?= )`, "g");
    for (const m of src.matchAll(re)) {
      // A relational `>` or `<` must not be half of `>=`, `->`, `|>` etc.
      const before = src[m.index - 1];
      const after = src[m.index + from.length];
      if (before !== " " || after !== " ") continue;
      for (const r of to) add(m.index, from.length, r, op, `${from} -> ${r}`);
    }
  }

  for (const m of src.matchAll(/\b(True|False)\b/g)) {
    const r = m[1] === "True" ? "False" : "True";
    add(m.index, m[1].length, r, "boolean", `${m[1]} -> ${r}`);
  }

  // Drop a negation: `!x` -> `x` (never `!=`).
  for (const m of src.matchAll(/!(?=[A-Za-z_(])/g)) add(m.index, 1, "", "negation", "drop !");

  // Integer literals: n -> n + 1, and 0 <-> 1 both ways.
  for (const m of src.matchAll(/(?<![A-Za-z0-9_#])\d[\d_]*(?![A-Za-z0-9_])/g)) {
    const n = BigInt(m[0].replace(/_/g, ""));
    const r = n === 1n ? "0" : String(n + 1n);
    add(m.index, m[0].length, r, "constant", `${m[0]} -> ${r}`);
  }

  // An option built in an expression becomes None (patterns are left alone:
  // a `Some(x) ->` branch would not compile without its binding).
  for (const m of src.matchAll(/\bSome\(/g)) {
    const close = matchParen(src, m.index + 4);
    if (/^\s*->/.test(src.slice(close + 1))) continue;
    add(m.index, close + 1 - m.index, "None", "option", `${src.slice(m.index, close + 1)} -> None`);
  }

  // Collection quantifiers.
  for (const m of src.matchAll(/\blist\.(all|any)\(/g)) {
    const r = m[1] === "all" ? "any" : "all";
    add(m.index + 5, m[1].length, r, "quantifier", `list.${m[1]} -> list.${r}`);
  }

  // Drop one clause of an `and { }` or `or { }` block: replace it with the
  // block's identity (True for and, False for or), which keeps it compiling.
  for (const m of src.matchAll(/\b(and|or)\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    if (!inCode(m.index, m[0].length)) continue;
    const close = matchBrace(src, mask, open);
    const identity = m[1] === "and" ? "True" : "False";
    for (const [s, e] of topLevelItems(src, mask, open + 1, close)) {
      const clause = src.slice(s, e).replace(/\s+/g, " ").trim();
      const short = clause.length > 60 ? `${clause.slice(0, 57)}...` : clause;
      add(s, e - s, identity, "drop-clause", `${m[1]} { } drops: ${short}`, true);
    }
  }

  // Replace the body of a rule with True and with False: functions declared
  // `-> Bool` or named *_rule, and validator handlers.
  for (const m of src.matchAll(/^\s*(?:pub\s+)?fn\s+([a-z_][a-z0-9_]*)\s*\(/gm)) {
    if (!inCode(m.index + m[0].indexOf("fn"), 2)) continue;
    const name = m[1];
    const open = bodyOpen(src, mask, m.index + m[0].length - 1);
    const header = src.slice(m.index, open);
    if (!/->\s*Bool\s*$/.test(header) && !name.endsWith("_rule")) continue;
    bodies(name, open);
  }
  for (const m of src.matchAll(/^\s+([a-z_]+)\s*\(/gm)) {
    if (!HANDLERS.has(m[1])) continue;
    if (!inCode(m.index + m[0].indexOf(m[1]), m[1].length)) continue;
    bodies(`${m[1]} handler`, bodyOpen(src, mask, m.index + m[0].length - 1));
  }
  function bodies(name, open) {
    const close = matchBrace(src, mask, open);
    const inner = src.slice(open + 1, close).trim();
    if (inner === "True" || inner === "False") return;
    for (const v of ["True", "False"]) {
      add(open + 1, close - open - 1, ` ${v} `, "body", `body of ${name} -> ${v}`, true);
    }
  }

  // Keep the order stable and drop exact duplicates.
  const seen = new Set();
  return out
    .sort((a, b) => a.offset - b.offset || a.desc.localeCompare(b.desc))
    .filter((x) => {
      const k = `${x.offset}|${x.length}|${x.replacement}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/** Offset of the `)` that closes the `(` at `open`. */
function matchParen(src, open) {
  let depth = 0;
  for (let k = open; k < src.length; k++) {
    if (src[k] === "(") depth++;
    else if (src[k] === ")" && --depth === 0) return k;
  }
  throw new Error(`unbalanced paren at offset ${open}`);
}

/** The `{` that opens a function body, given the `(` of its parameters. */
function bodyOpen(src, mask, paren) {
  let depth = 0;
  for (let k = paren; k < src.length; k++) {
    if (!mask[k]) continue;
    if (src[k] === "(") depth++;
    else if (src[k] === ")") depth--;
    else if (src[k] === "{" && depth === 0) return k;
  }
  throw new Error(`no body after offset ${paren}`);
}

/** [start, end) of each comma-separated item at the top level of a block. */
function topLevelItems(src, mask, from, to) {
  const items = [];
  let depth = 0;
  let start = from;
  const push = (s, e) => {
    while (s < e && /\s/.test(src[s])) s++;
    while (e > s && /\s/.test(src[e - 1])) e--;
    if (e > s) items.push([s, e]);
  };
  for (let k = from; k < to; k++) {
    if (!mask[k]) continue;
    const c = src[k];
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      push(start, k);
      start = k + 1;
    }
  }
  push(start, to);
  return items;
}

// ---------------------------------------------------------------- running

function run(cmd, args, cwd) {
  return new Promise((done) => {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    child.on("error", (e) => {
      clearTimeout(timer);
      done({ code: null, signal: null, stdout: "", stderr: String(e), spawnError: e });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      done({ code, signal, stdout, stderr });
    });
  });
}

/** Classify one `aiken check` run. */
export function classify({ code, signal, stdout }) {
  if (signal) return { status: "timeout" };
  let report = null;
  try {
    report = JSON.parse(stdout);
  } catch {
    report = null;
  }
  if (!report || !report.summary) return { status: code === 0 ? "survived" : "stillborn" };
  const failed = report.summary.failed ?? 0;
  const failing = (report.modules ?? [])
    .flatMap((m) => (m.tests ?? []).filter((t) => t.status !== "pass").map((t) => `${m.name}.${t.title}`));
  if (failed > 0 || code !== 0) return { status: "killed", failing };
  return { status: "survived" };
}

function hashOf(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function makeCopy() {
  const dir = mkdtempSync(join(tmpdir(), "aiken-mutate-"));
  for (const name of ["aiken.toml", "aiken.lock", "validators", "lib", "build"]) {
    const from = join(root, name);
    if (existsSync(from)) cpSync(from, join(dir, name), { recursive: true });
  }
  rmSync(join(dir, "build", "aiken-compile.lock"), { force: true });
  return dir;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const files = sourceFiles().filter((f) => !opts.only || f.includes(opts.only));
  const all = [];
  for (const file of files) {
    const src = readFileSync(join(root, file), "utf8");
    for (const m of mutantsOf(src)) {
      all.push({ ...m, file, line: lineOf(src, m.offset), text: lineText(src, m.offset) });
    }
  }

  if (!all.length) throw new Error("no mutants to run (check --only)");

  if (opts.list) {
    for (const m of all) console.log(`${m.file}:${m.line}  [${m.op}]  ${m.desc}`);
    console.log(`${all.length} mutants`);
    return;
  }

  const before = new Map(files.map((f) => [f, hashOf(join(root, f))]));
  const copies = Array.from({ length: Math.min(opts.jobs, all.length) || 1 }, makeCopy);
  const cleanup = () => copies.forEach((d) => rmSync(d, { recursive: true, force: true }));
  process.on("SIGINT", () => {
    cleanup();
    process.exit(130);
  });

  try {
    // The unmutated code must pass, or every result below means nothing.
    const first = await run("aiken", ["check", "--seed", SEED], copies[0]);
    if (first.spawnError) throw new Error(`cannot run aiken: ${first.spawnError.message}`);
    const base = classify(first);
    if (base.status !== "survived") throw new Error(`baseline aiken check is not green (${base.status})`);
    const baseTests = JSON.parse(first.stdout).summary.total;

    const results = new Array(all.length);
    let next = 0;
    let finished = 0;
    const started = Date.now();
    const worker = async (dir) => {
      while (next < all.length) {
        const i = next++;
        const m = all[i];
        const path = join(dir, m.file);
        const original = readFileSync(path, "utf8");
        try {
          writeFileSync(path, original.slice(0, m.offset) + m.replacement + original.slice(m.offset + m.length));
          results[i] = { ...m, ...classify(await run("aiken", ["check", "--seed", SEED], dir)) };
        } catch (e) {
          results[i] = { ...m, status: "error", error: String(e) };
        } finally {
          writeFileSync(path, original);
        }
        finished++;
        const r = results[i];
        process.stderr.write(`[${finished}/${all.length}] ${r.status.padEnd(9)} ${m.file}:${m.line} ${m.desc}\n`);
      }
    };
    await Promise.all(copies.map(worker));

    for (const [f, h] of before) {
      if (hashOf(join(root, f)) !== h) throw new Error(`${f} changed during the run: check git diff`);
    }

    const seconds = Math.round((Date.now() - started) / 1000);
    const history = previousHistory(opts.out);
    writeFileSync(opts.out, report(results, { files, baseTests, seconds, only: opts.only, history }));
    const count = (s) => results.filter((r) => r.status === s).length;
    console.log(
      `${results.length} mutants: ${count("killed")} killed, ${count("survived")} survived, ` +
        `${count("stillborn")} did not compile, ${count("timeout") + count("error")} timed out or errored. ` +
        `Report: ${relative(process.cwd(), opts.out)}`,
    );
  } finally {
    cleanup();
  }
}

// ---------------------------------------------------------------- report

function loadNotes() {
  const path = join(root, "scripts", "mutation-notes.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

export function noteKey(m) {
  return `${m.file} | ${m.text} | ${m.desc}`;
}

/** The history rows of an earlier report, so each run adds one line. */
function previousHistory(path) {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8");
  const at = text.indexOf("## History");
  if (at === -1) return [];
  return text
    .slice(at)
    .split("\n")
    .filter((l) => /^\| \d{4}-/.test(l));
}

function report(results, { files, baseTests, seconds, only, history }) {
  const notes = loadNotes();
  const count = (s) => results.filter((r) => r.status === s).length;
  const killed = count("killed");
  const survived = count("survived");
  const score = killed + survived ? ((100 * killed) / (killed + survived)).toFixed(1) : "n/a";
  const date = new Date().toISOString().slice(0, 10);
  const lines = [];
  lines.push("# Mutation testing");
  lines.push("");
  lines.push(
    "I change the validator and library sources one small step at a time and run `aiken check` " +
      "on each change (a mutant). A mutant is killed when a test fails. If every test still passes, " +
      "it survived: either a test is missing, or the change does not alter behaviour (an equivalent " +
      "mutant). Mutants that do not compile are counted apart and never as kills.",
  );
  lines.push("");
  lines.push("Run it with `just mutate` (or `node scripts/mutate.mjs`) in `on-chain/`. It needs no dependencies.");
  lines.push("");
  lines.push("## Latest run");
  lines.push("");
  lines.push(`- Date: ${date}`);
  lines.push(`- Files: ${files.map((f) => `\`${f}\``).join(", ")}${only ? ` (filtered by \`${only}\`)` : ""}`);
  lines.push(`- Tests in the suite: ${baseTests} (property tests with seed ${SEED})`);
  lines.push(`- Mutants run: ${results.length}`);
  lines.push(`- Killed: ${killed}`);
  lines.push(`- Survived: ${survived}`);
  lines.push(`- Did not compile: ${count("stillborn")}`);
  if (count("timeout") + count("error")) lines.push(`- Timed out or errored: ${count("timeout") + count("error")}`);
  lines.push(`- Mutation score (killed / (killed + survived)): ${score}%`);
  lines.push(`- Wall time: ${seconds} s`);
  lines.push("");
  lines.push("## By operator");
  lines.push("");
  lines.push("| Operator | Run | Killed | Survived | Did not compile |");
  lines.push("| --- | ---: | ---: | ---: | ---: |");
  const ops = [...new Set(results.map((r) => r.op))];
  for (const op of ops) {
    const rs = results.filter((r) => r.op === op);
    const c = (s) => rs.filter((r) => r.status === s).length;
    lines.push(`| ${op} | ${rs.length} | ${c("killed")} | ${c("survived")} | ${c("stillborn")} |`);
  }
  lines.push("");
  lines.push("## History");
  lines.push("");
  lines.push("One line per run; the newest is last.");
  lines.push("");
  lines.push("| Date | Tests | Mutants | Killed | Survived | Did not compile | Score |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const h of history) lines.push(h);
  lines.push(
    `| ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC | ${baseTests} | ${results.length} | ` +
      `${killed} | ${survived} | ${count("stillborn")} | ${score}% |`,
  );
  lines.push("");
  lines.push("## Survivors");
  lines.push("");
  const survivors = results.filter((r) => r.status === "survived" || r.status === "timeout" || r.status === "error");
  if (!survivors.length) {
    lines.push("None.");
  } else {
    lines.push("| File | Line | Mutation | Note |");
    lines.push("| --- | ---: | --- | --- |");
    for (const s of survivors) {
      const note = notes[noteKey(s)] ?? (s.status === "survived" ? "Not yet triaged." : s.status);
      lines.push(`| \`${s.file}\` | ${s.line} | ${esc(s.desc)} | ${esc(note)} |`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

function esc(s) {
  return String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}
