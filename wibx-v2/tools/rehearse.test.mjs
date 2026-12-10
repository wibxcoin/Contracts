// HYG-02: a rehearse.sh run that fails, gets Ctrl-C or SIGTERM before "rehearsal OK" leaves its two committed files as they were; one that reaches it keeps what it wrote.
// Run: node --test tools/rehearse.test.mjs   (needs bash and jq; stub anvil/cast/forge, no RPC)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, chmodSync, existsSync, readdirSync, rmSync, openSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const contracts = new URL('../packages/contracts/', import.meta.url).pathname;
const FILES = ['deployments/31337.json', 'script/config/31337.json'];

const STUBS = {
  // ANVIL=slow takes 2s to exit on TERM; ANVIL=stuck ignores it. Both touch "termed" when cleanup's kill lands.
  anvil: `#!/usr/bin/env bash
echo $$ > "$STUB/anvil.pid"; touch "$STUB/up"
case "$ANVIL" in
  slow) trap 'touch "$STUB/termed"; sleep 2; exit 0' TERM ;;
  stuck) trap 'touch "$STUB/termed"' TERM ;;
  *) exec sleep 300 ;;
esac
while :; do sleep 300 & wait; done
`,
  // Port check fails until the "anvil" is up, then the startup loop finds chain 31337.
  cast: `#!/usr/bin/env bash
case "$1" in
  chain-id) [ -e "$STUB/up" ] && echo 31337 || exit 1 ;;
  keccak) echo 0x${'a'.repeat(64)} ;;
  nonce) echo 0 ;;
  code) echo 0x ;;
  *) exit 0 ;;
esac
`,
  // Clobbers both files (cwd = <tmp>/contracts), then fails or hangs. MODE=unrestorable also turns deployments/31337.json
  // into a dangling symlink, so the restore's cp fails even as root (a chmod 0444 would not stop root).
  forge: `#!/usr/bin/env bash
echo $$ > "$STUB/forge.pid"
echo corrupt > script/config/31337.json; echo partial > deployments/31337.json
if [ "$MODE" = unrestorable ]; then rm deployments/31337.json; ln -s "$STUB/gone/31337.json" deployments/31337.json; fi
if [ "$MODE" = hang ]; then touch "$STUB/hang"; exec sleep 300; fi
exit 1
`,
};

function setup({ missing = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'rehearse-test-'));
  for (const d of ['bin', 'run-tmp', 'contracts/script/config', 'contracts/deployments', 'snapshot/out/26438039']) {
    mkdirSync(join(dir, d), { recursive: true });
  }
  copyFileSync(join(contracts, 'script/rehearse.sh'), join(dir, 'contracts/script/rehearse.sh'));
  for (const f of FILES) copyFileSync(join(contracts, f), join(dir, 'contracts', f));
  writeFileSync(join(dir, 'snapshot/out/26438039/meta.json'), '{}');
  for (const [name, body] of Object.entries(STUBS)) {
    writeFileSync(join(dir, 'bin', name), body);
    chmodSync(join(dir, 'bin', name), 0o755);
  }
  if (missing) rmSync(join(dir, 'contracts', FILES[0]));
  const originals = FILES.map((f) => (existsSync(join(dir, 'contracts', f)) ? readFileSync(join(dir, 'contracts', f)) : null));
  return { dir, originals };
}

// stderr goes to <dir>/stderr (a pipe would stay open while the hang stubs live).
function run(dir, mode, anvil = '') {
  const err = openSync(join(dir, 'stderr'), 'w');
  const child = spawn('bash', [join(dir, 'contracts/script/rehearse.sh')], {
    detached: true,
    stdio: ['ignore', 'ignore', err],
    env: {
      ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, STUB: dir, MODE: mode, ANVIL: anvil,
      FORK_BLOCK: '1', ANVIL_PORT: '1', MAINNET_RPC_URL: 'http://stub.invalid', TMPDIR: join(dir, 'run-tmp'),
    },
  });
  closeSync(err);
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  return { child, exited };
}

async function waitFor(path) {
  for (let t = 0; t < 400; t++) {
    if (existsSync(path)) return;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${path}`);
}

const pid = (dir, f) => Number(readFileSync(join(dir, f), 'utf8'));

// A script that dies before the backup (missing jq, bad meta.json path...) would pass the restore check vacuously.
function assertClobbered(dir) {
  assert.ok(existsSync(join(dir, 'forge.pid')), 'rehearse.sh exited before the forge stub ran');
}

function assertRestored(dir, originals) {
  FILES.forEach((f, i) => {
    const p = join(dir, 'contracts', f);
    if (originals[i] === null) assert.equal(existsSync(p), false, `${f} was missing at the start and must stay missing`);
    else assert.deepEqual(readFileSync(p), originals[i], `${f} not restored`);
  });
  assert.deepEqual(readdirSync(join(dir, 'run-tmp')).filter((e) => e.startsWith('rehearse.')), [], 'backup dir leaked');
}

// Stray stubs from a failed assertion must not outlive the test.
function reap(dir, child) {
  try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  for (const f of ['anvil.pid', 'forge.pid']) {
    try { process.kill(Number(readFileSync(join(dir, f), 'utf8')), 'SIGKILL'); } catch {}
  }
  rmSync(dir, { recursive: true, force: true });
}

test('HYG-02: a failed run restores both files', { timeout: 60_000 }, async () => {
  const { dir, originals } = setup();
  const { child, exited } = run(dir, 'fail');
  try {
    assert.notEqual(await exited, 0);
    assertClobbered(dir);
    assertRestored(dir, originals);
  } finally { reap(dir, child); }
});

test('HYG-02: Ctrl-C (SIGINT to the process group) restores both files', { timeout: 60_000 }, async () => {
  const { dir, originals } = setup();
  const { child, exited } = run(dir, 'hang');
  try {
    await waitFor(join(dir, 'hang'));
    process.kill(-child.pid, 'SIGINT');
    assert.equal(await exited, 130);
    assertRestored(dir, originals);
  } finally { reap(dir, child); }
});

test('HYG-02: SIGTERM with anvil already dead still restores', { timeout: 60_000 }, async () => {
  const { dir, originals } = setup();
  const { child, exited } = run(dir, 'hang');
  try {
    await waitFor(join(dir, 'hang'));
    process.kill(pid(dir, 'anvil.pid'), 'SIGKILL');
    process.kill(child.pid, 'SIGTERM');
    // bash defers the trap while its foreground child runs; killing the forge stub releases it.
    process.kill(pid(dir, 'forge.pid'), 'SIGKILL');
    assert.equal(await exited, 143);
    assertRestored(dir, originals);
  } finally { reap(dir, child); }
});

// Regression for review WR-01 (iteration 1). bash >= 4 (CI) lets a signal interrupt cleanup's anvil wait; the old order
// (kill/wait before the restore, no signal masking) then ran 'exit 143' and skipped the restore. bash 3.2 hides the bug.
test('HYG-02: a second SIGTERM while cleanup waits for a slow anvil still restores', { timeout: 60_000 }, async () => {
  const { dir, originals } = setup();
  const { child, exited } = run(dir, 'hang', 'slow');
  try {
    await waitFor(join(dir, 'hang'));
    process.kill(child.pid, 'SIGTERM');
    process.kill(pid(dir, 'forge.pid'), 'SIGKILL'); // releases the deferred trap
    await waitFor(join(dir, 'termed')); // cleanup reached its kill; the anvil now takes 2s to exit
    process.kill(child.pid, 'SIGTERM');
    assert.equal(await exited, 143);
    assertRestored(dir, originals);
  } finally { reap(dir, child); }
});

// Regression for review WR-02 (iteration 1): a failed restore must keep the backup (it may hold the only copy of
// uncommitted edits), say where it is, and still restore the other file.
test('HYG-02: a failed restore keeps the backup and says where', { timeout: 60_000 }, async () => {
  const { dir, originals } = setup();
  const { child, exited } = run(dir, 'unrestorable');
  try {
    assert.notEqual(await exited, 0);
    assertClobbered(dir);
    assert.deepEqual(readFileSync(join(dir, 'contracts', FILES[1])), originals[1], `${FILES[1]} not restored`);
    const baks = readdirSync(join(dir, 'run-tmp')).filter((e) => e.startsWith('rehearse.'));
    assert.equal(baks.length, 1, 'backup dir deleted although the restore failed');
    const bak = join(dir, 'run-tmp', baks[0]);
    originals.forEach((o, i) => assert.deepEqual(readFileSync(join(bak, String(i))), o, `backup ${i}`));
    assert.ok(readFileSync(join(dir, 'stderr'), 'utf8').includes(`rehearse: restore failed, backup kept in ${bak}\n`), 'no warning naming the backup');
  } finally { reap(dir, child); }
});

// Review IN-01 (iteration 2): once the restore is done nothing is at stake, so a second SIGTERM must end the run even
// when anvil ignores TERM (a cleanup that ignored signals through the anvil wait hung there until SIGKILL).
test('HYG-02: a second SIGTERM after the restore ends a run whose anvil ignores TERM', { timeout: 60_000 }, async () => {
  const { dir, originals } = setup();
  const { child, exited } = run(dir, 'hang', 'stuck');
  try {
    await waitFor(join(dir, 'hang'));
    process.kill(child.pid, 'SIGTERM');
    process.kill(pid(dir, 'forge.pid'), 'SIGKILL');
    await waitFor(join(dir, 'termed'));
    process.kill(child.pid, 'SIGTERM');
    assert.equal(await Promise.race([exited, sleep(10_000, 'still running', { ref: false })]), 143);
    assertRestored(dir, originals);
  } finally { reap(dir, child); }
});

test('HYG-02: a file missing at the start is removed, not left partial', { timeout: 60_000 }, async () => {
  const { dir, originals } = setup({ missing: true });
  const { child, exited } = run(dir, 'fail');
  try {
    assert.notEqual(await exited, 0);
    assertClobbered(dir);
    assertRestored(dir, originals);
  } finally { reap(dir, child); }
});

// The rehearsal owns only chain 31337 files: a mainnet draft left by an interrupted broadcast is the one input
// finalize/RESUME accept and cannot be regenerated, so it survives (a finalized mainnet deploy) or blocks the run (not finalized).
function plant(dir, files) {
  for (const f of files) {
    mkdirSync(join(dir, 'contracts', f, '..'), { recursive: true });
    writeFileSync(join(dir, 'contracts', f), `keep ${f}`);
  }
}

test('rehearse deletes only its own chain 31337 drafts and dry-run files', { timeout: 60_000 }, async () => {
  const { dir } = setup();
  const keep = ['deployments/1.json', 'deployments/drafts/1-2.json', 'deployments/dry-run/1.json'];
  const own = ['deployments/drafts/31337-0.json', 'deployments/dry-run/31337.json'];
  plant(dir, [...keep, ...own]);
  const { child, exited } = run(dir, 'fail');
  try {
    assert.notEqual(await exited, 0);
    assertClobbered(dir);
    for (const f of keep) assert.equal(readFileSync(join(dir, 'contracts', f), 'utf8'), `keep ${f}`, `${f} must survive`);
    for (const f of own) assert.equal(existsSync(join(dir, 'contracts', f)), false, `${f} must be removed`);
  } finally { reap(dir, child); }
});

const RUN = 'broadcast/Deploy.s.sol/1/run-latest.json';

// The refusal keys on a recorded mainnet broadcast, not on the draft: Deploy.s.sol writes the draft during the
// simulation, before the Ledger signs, so a declined signing leaves a draft with no broadcast behind it.
test('rehearse refuses to start while a mainnet broadcast is not finalized, touching nothing', { timeout: 60_000 }, async () => {
  const { dir, originals } = setup();
  plant(dir, ['deployments/drafts/1-2.json', RUN, 'deployments/drafts/31337-0.json']);
  const { child, exited } = run(dir, 'fail');
  try {
    assert.notEqual(await exited, 0);
    assert.equal(existsSync(join(dir, 'forge.pid')), false, 'forge must not run');
    assert.equal(existsSync(join(dir, 'up')), false, 'anvil must not start');
    assert.equal(readFileSync(join(dir, 'contracts/deployments/drafts/1-2.json'), 'utf8'), 'keep deployments/drafts/1-2.json');
    assert.equal(readFileSync(join(dir, 'contracts', RUN), 'utf8'), `keep ${RUN}`);
    assert.ok(existsSync(join(dir, 'contracts/deployments/drafts/31337-0.json')), 'no destructive step before the refusal');
    const err = readFileSync(join(dir, 'stderr'), 'utf8');
    assert.match(err, /rehearse: .*unfinalized mainnet broadcast/);
    assert.ok(err.includes(RUN) && err.includes('deployments/1.json'), 'the message names the condition that tripped');
    assert.match(err, /real broadcast/, 'a recorded broadcast is treated as real: stop and escalate');
    assert.match(err, /never delete the draft or broadcast\/Deploy\.s\.sol\/1\//i, 'the message forbids deleting the draft and the broadcast folder');
    assert.doesNotMatch(err, /declined|by hand|then remove/, 'no instruction to remove the draft or the broadcast folder, whatever the signing did');
    assertRestored(dir, originals);
  } finally { reap(dir, child); }
});

// Orphan draft of a declined or timed-out signing: no run-latest.json, nothing went on chain, so it must not block.
test('rehearse is not blocked by a mainnet draft without a recorded broadcast, and keeps it', { timeout: 60_000 }, async () => {
  const { dir } = setup();
  plant(dir, ['deployments/drafts/1-2.json']);
  const { child, exited } = run(dir, 'fail');
  try {
    assert.notEqual(await exited, 0);
    assertClobbered(dir); // the guard let it through: the forge stub ran
    assert.equal(readFileSync(join(dir, 'contracts/deployments/drafts/1-2.json'), 'utf8'), 'keep deployments/drafts/1-2.json', 'rehearse never deletes a mainnet draft');
    assert.doesNotMatch(readFileSync(join(dir, 'stderr'), 'utf8'), /unfinalized/);
  } finally { reap(dir, child); }
});

test('rehearse is not blocked by a mainnet broadcast that deployments/1.json finalized', { timeout: 60_000 }, async () => {
  const { dir } = setup();
  plant(dir, ['deployments/1.json', 'deployments/drafts/1-2.json', RUN]);
  const { child, exited } = run(dir, 'fail');
  try {
    assert.notEqual(await exited, 0);
    assertClobbered(dir);
    for (const f of ['deployments/1.json', 'deployments/drafts/1-2.json', RUN]) assert.equal(readFileSync(join(dir, 'contracts', f), 'utf8'), `keep ${f}`, `${f} must survive`);
    assert.doesNotMatch(readFileSync(join(dir, 'stderr'), 'utf8'), /unfinalized/);
  } finally { reap(dir, child); }
});

// The success path must NOT restore: the fork/e2e drift check compares what a good rehearsal regenerated. A full run to
// "rehearsal OK" needs the whole fork, so this runs the script's own cleanup() with OK=1 and OK="" (the latter proves
// the extraction works), and pins OK=1 right before "rehearsal OK" and ahead of the HOLD block that ends by SIGTERM.
test('HYG-02: a run that reaches "rehearsal OK" keeps the files it wrote', () => {
  const src = readFileSync(join(contracts, 'script/rehearse.sh'), 'utf8');
  const lines = src.split('\n');
  const ok = lines.indexOf('OK=1');
  assert.equal(lines.filter((l) => l.trim() === 'OK=1').length, 1, 'exactly one OK=1');
  assert.match(lines[ok + 1], /^echo "rehearsal OK /, 'OK=1 must come right before the "rehearsal OK" line');
  assert.ok(ok < lines.findIndex((l) => l.startsWith('if [ -n "${HOLD:-}" ]')), 'OK=1 must come before the HOLD block');

  const cleanup = src.match(/^cleanup\(\) \{\n[\s\S]*?\n\}\n/m)?.[0];
  assert.ok(cleanup, 'cleanup() not found in rehearse.sh');
  for (const [okVal, want] of [['1', 'new'], ['', 'old']]) {
    const dir = mkdtempSync(join(tmpdir(), 'rehearse-ok-'));
    try {
      mkdirSync(join(dir, 'bak'));
      for (const i of [0, 1]) {
        writeFileSync(join(dir, 'bak', String(i)), 'old');
        writeFileSync(join(dir, `f${i}`), 'new');
      }
      const r = spawnSync('bash', ['-c', `set -euo pipefail; cd "$1"; KEEP=(f0 f1); BAK=bak; OK="$2"
sleep 300 & ANVIL_PID=$!
${cleanup}cleanup; exit 0`, 'bash', dir, okVal], { encoding: 'utf8', timeout: 20_000 });
      assert.equal(r.status, 0, r.stderr); // cleanup's own status is wait's 143 for the killed anvil
      assert.equal(r.stderr, '');
      for (const i of [0, 1]) assert.equal(readFileSync(join(dir, `f${i}`), 'utf8'), want, `OK="${okVal}": f${i}`);
      assert.equal(existsSync(join(dir, 'bak')), false, `OK="${okVal}": backup dir left behind`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});
