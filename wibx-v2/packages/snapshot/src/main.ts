import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { EXCLUDED } from './exclusions.ts';
import { DEFAULT_FIXTURE_PATH, DEFAULT_FORK_FIXTURE_PATH, forkFixture, makeFixture } from './fixture.ts';
import { toJson } from './json.ts';
import { legacyState, renderLegacyStateMd } from './legacy-state.ts';
import { type BlockRef, createRpc, DEFAULT_RPC_URL, type Rpc, resolveBlock } from './rpc.ts';
import { SHARD_KEYS } from './shards.ts';
import { snapshot } from './snapshot.ts';
import { LABELS, renderTaintMd, traceTaint } from './taint.ts';
import { verifyFixture, verifyMeta } from './verify.ts';

export type Deps = {
  readFile(path: string): string;
  writeFile(path: string, data: string): void;
  log(line: string): void;
  error(line: string): void;
  rpcUrl(): string;
  rpc(url: string): Rpc;
};

export const ANALYSIS_DIR = fileURLToPath(new URL('../out/analysis/', import.meta.url));
// snapshot --block N writes out/<N>/ under here (the committed artifact Phases 6 and 7 read).
export const SNAPSHOT_DIR = fileURLToPath(new URL('../out/', import.meta.url));

export const defaultDeps: Deps = {
  readFile: (path) => readFileSync(path, 'utf8'),
  writeFile: (path, data) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  },
  log: (line) => console.log(line),
  error: (line) => console.error(line),
  // `||`, not `??`: an empty ARCHIVE_RPC_URL falls back too (and would break URL redaction).
  rpcUrl: () => process.env.ARCHIVE_RPC_URL || DEFAULT_RPC_URL,
  rpc: createRpc,
};

const USAGE =
  'usage: snapshot fixture [--out <path>] | verify [<path>] | legacy-state --block <N> | taint --block <N> | fork-fixture --block <N> [--out <path>] | snapshot --block <N> [--out <dir>] | verify --block <N> [--out <dir>]';

type Analysis = { report: unknown; md: string; summary: string };

// Every form a secret-bearing RPC URL takes in an error line: as given, as viem prints it (getUrl strips
// userinfo and re-serializes, so it no longer equals `url`), host+path, and each userinfo, path segment
// (4+ chars, so `v2` stays readable) and query piece on its own. Longest first, so whole forms win.
export function redact(msg: string, url: string): string {
  const forms = [url];
  try {
    const u = new URL(url);
    forms.push(u.username, u.password, u.search.slice(1), ...u.searchParams.values());
    forms.push(...u.pathname.split('/').filter((s) => s.length >= 4));
    u.username = '';
    u.password = '';
    forms.push(u.toString(), u.host + u.pathname);
  } catch {
    // Unparsable: only the verbatim form can appear.
  }
  return forms
    .filter((f) => f !== '')
    .sort((a, b) => b.length - a.length)
    .reduce((m, f) => m.replaceAll(f, '[ARCHIVE_RPC_URL]'), msg);
}

// Shared by every RPC-backed subcommand: validate --block, then run `work` with an rpc and N. The single
// redaction sink: the URL never reaches an error line (paid URLs carry keys), and a failure writes nothing.
async function withRpc(name: string, n: string, deps: Deps, work: (rpc: Rpc, n: bigint) => Promise<number>): Promise<number> {
  if (!/^[0-9]+$/.test(n)) {
    deps.error(USAGE);
    return 2;
  }
  const url = deps.rpcUrl();
  try {
    return await work(deps.rpc(url), BigInt(n));
  } catch (e) {
    deps.error(`${name} failed: ${redact(e instanceof Error ? e.message : String(e), url)}`);
    deps.error('Set ARCHIVE_RPC_URL to an archive endpoint (historical eth_call and full-range eth_getLogs)');
    return 1;
  }
}

// Shared by every on-chain analysis: resolve a finalized N, build the whole report, and only then
// write ANALYSIS_DIR/<N>/<name>.{json,md}.
function analysis(name: string, n: string, deps: Deps, build: (rpc: Rpc, block: BlockRef) => Promise<Analysis>): Promise<number> {
  return withRpc(name, n, deps, async (rpc, bn) => {
    const block = await resolveBlock(rpc, bn);
    const { report, md, summary } = await build(rpc, block);
    const json = toJson(report);
    const dir = join(ANALYSIS_DIR, block.number.toString());
    deps.writeFile(join(dir, `${name}.json`), json);
    deps.writeFile(join(dir, `${name}.md`), md);
    deps.log(`wrote ${join(dir, `${name}.json`)} and ${join(dir, `${name}.md`)}`);
    deps.log(summary);
    return 0;
  });
}

export async function run(argv: string[], deps: Deps = defaultDeps): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { out: { type: 'string' }, block: { type: 'string' } } });
  } catch (e) {
    deps.error(`${(e as Error).message}\n${USAGE}`);
    return 2;
  }
  const [cmd] = parsed.positionals;
  if (cmd === 'fixture') {
    const out = parsed.values.out ?? DEFAULT_FIXTURE_PATH;
    const json = makeFixture();
    deps.writeFile(out, json);
    deps.log(`wrote ${out} root=${(JSON.parse(json) as { root: string }).root}`);
    return 0;
  }
  if (cmd === 'verify' && parsed.values.block === undefined) {
    // `verify --out <dir>` without --block would verify the fixture and print a false OK: usage.
    if (parsed.values.out !== undefined) {
      deps.error(USAGE);
      return 2;
    }
    const path = parsed.positionals[1] ?? DEFAULT_FIXTURE_PATH;
    let json: string;
    try {
      json = deps.readFile(path);
    } catch (e) {
      deps.error(`cannot read ${path}: ${(e as Error).message}`);
      return 1;
    }
    const problems = verifyFixture(json);
    if (problems.length > 0) {
      for (const p of problems) deps.error(p);
      return 1;
    }
    const f = JSON.parse(json) as { leaves: unknown[]; root: string; treeTotal: string };
    deps.log(`OK root=${f.root} leaves=${f.leaves.length} treeTotal=${f.treeTotal}`);
    return 0;
  }
  const n = parsed.values.block ?? '';
  const outDir = (bn: bigint) => parsed.values.out ?? join(SNAPSHOT_DIR, String(bn));
  if (cmd === 'snapshot')
    return withRpc('snapshot', n, deps, async (rpc, bn) => {
      const { files, summary } = await snapshot(rpc, bn, { report: true });
      // Write-after-complete: snapshot() resolved, so a failed run never leaves a partial out/<N>/.
      const dir = outDir(bn);
      for (const [rel, data] of Object.entries(files)) deps.writeFile(join(dir, rel), data);
      deps.log(`wrote ${Object.keys(files).length} files to ${dir}`);
      deps.log(summary);
      return 0;
    });
  if (cmd === 'verify') {
    // `verify <path> --block N` is ambiguous (fixture or chain?): usage, before any rpc.
    if (parsed.positionals.length > 1) {
      deps.error(USAGE);
      return 2;
    }
    // Read every root-relevant file, check meta.json against its schema (verifyMeta) and load tree.json (load
    // validates every leaf and node) BEFORE the chain work, so a missing or malformed file fails in seconds, not after minutes of RPC; each missing path is
    // named. Then regenerate from the chain and byte-compare. Called without the report option: report.* depends
    // only on classification (about 12 min of getCode) and never on the root, so it is neither rebuilt nor compared.
    // A malformed file throws into withRpc: exit 1.
    return withRpc('verify', n, deps, async (rpc, bn) => {
      const dir = outDir(bn);
      const disk: Record<string, string> = {};
      const missing: string[] = [];
      for (const rel of ['meta.json', 'tree.json', ...SHARD_KEYS.map((k) => `proofs/${k}.json`)]) {
        try {
          disk[rel] = deps.readFile(join(dir, rel));
        } catch (e) {
          missing.push(`cannot read ${join(dir, rel)}: ${(e as Error).message}`);
        }
      }
      for (const m of missing) deps.error(m);
      if (missing.length > 0) return 1;
      // The meta on disk is untrusted until it passes its own schema, before any chain read.
      const metaProblems = verifyMeta(disk['meta.json'] as string);
      for (const p of metaProblems) deps.error(`${join(dir, 'meta.json')}: ${p}`);
      if (metaProblems.length > 0) return 1;
      const tree = StandardMerkleTree.load(JSON.parse(disk['tree.json'] as string) as Parameters<typeof StandardMerkleTree.load>[0]);
      const metaRoot = (JSON.parse(disk['meta.json'] as string) as { root: unknown }).root;
      const { files, summary } = await snapshot(rpc, bn);
      const problems = Object.keys(files)
        .sort()
        .filter((rel) => disk[rel] !== files[rel])
        .map((rel) => `${join(dir, rel)} differs from the chain at block ${bn}`);
      if (tree.root !== metaRoot) problems.unshift(`${join(dir, 'tree.json')} root ${tree.root} does not match meta.json root ${metaRoot}`);
      for (const p of problems) deps.error(p);
      if (problems.length > 0) return 1;
      deps.log(`OK ${summary}`);
      return 0;
    });
  }
  if (cmd === 'fork-fixture') {
    // Not under ANALYSIS_DIR: the output is a committed test fixture. forkFixture resolves the block.
    const out = parsed.values.out ?? DEFAULT_FORK_FIXTURE_PATH;
    return withRpc('fork-fixture', n, deps, async (rpc, bn) => {
      const json = await forkFixture(rpc, bn);
      deps.writeFile(out, json);
      deps.log(`wrote ${out} root=${(JSON.parse(json) as { root: string }).root}`);
      return 0;
    });
  }
  if (cmd === 'legacy-state')
    return analysis('legacy-state', n, deps, async (rpc, block) => {
      const r = await legacyState(rpc, block);
      return {
        report: r,
        md: renderLegacyStateMd(r),
        summary: `block=${r.block.number} activePausers=${r.pausers.active.length} bchActive=${r.bch.activeCount}`,
      };
    });
  if (cmd === 'taint')
    // Roots come only from excluded.json; the trace flags, it never edits that file.
    return analysis('taint', n, deps, async (rpc, block) => {
      const r = await traceTaint(rpc, { roots: EXCLUDED.map((e) => e.address), labels: LABELS, block });
      return {
        report: r,
        md: renderTaintMd(r),
        summary: `block=${r.block.number} hops=${r.hops.length} flagged=${r.reached.filter((x) => x.flagged).length}`,
      };
    });
  deps.error(USAGE);
  return 2;
}
