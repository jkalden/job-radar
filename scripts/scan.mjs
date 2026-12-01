// Public-safety scan. Run before every commit (the pre-commit hook does it).
//
//   node scripts/scan.mjs --staged   what is about to be committed
//   node scripts/scan.mjs --all      every tracked and untracked, non-ignored file
//
// Two layers: our own checks (scripts/lib/public-check.mjs) and gitleaks.
// The scan only passes when both ran and both are clean. If gitleaks cannot
// run, the scan fails: an incomplete scan must not look like a clean one.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkFile, parseDenylist } from './lib/public-check.mjs';

const GITLEAKS_IMAGE = 'ghcr.io/gitleaks/gitleaks:v8.30.1';
const DENYLIST_FILE = '.private-denylist';

const args = new Set(process.argv.slice(2));
const mode = args.has('--staged') ? 'staged' : args.has('--all') ? 'all' : null;
// For developing the scanner itself. The pre-commit hook never passes this.
const customOnly = args.has('--custom-only');

if (!mode) {
  console.error('Usage: node scripts/scan.mjs --staged | --all [--custom-only]');
  process.exit(2);
}

function git(gitArgs) {
  return execFileSync('git', gitArgs, { maxBuffer: 256 * 1024 * 1024 });
}

function listFiles() {
  const gitArgs =
    mode === 'staged'
      ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']
      : ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
  return git(gitArgs).toString('utf8').split('\0').filter(Boolean);
}

function readFile(path) {
  // Staged mode reads the staged blob, not the working copy: that is what gets committed.
  if (mode === 'staged') return git(['show', `:${path}`]);
  return existsSync(path) ? readFileSync(path) : null;
}

function canRun(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { stdio: 'ignore' });
  return !result.error && result.status === 0;
}

function runGitleaks(directory) {
  const scanArgs = ['--redact', '--no-banner'];
  if (canRun('gitleaks', ['version'])) {
    return spawnSync('gitleaks', ['dir', directory, ...scanArgs], { stdio: 'inherit' });
  }
  if (canRun('docker', ['version'])) {
    return spawnSync(
      'docker',
      ['run', '--rm', '-v', `${directory}:/scan:ro`, GITLEAKS_IMAGE, 'dir', '/scan', ...scanArgs],
      { stdio: 'inherit' },
    );
  }
  return null;
}

const denylist = existsSync(DENYLIST_FILE) ? parseDenylist(readFileSync(DENYLIST_FILE, 'utf8')) : [];
const files = listFiles();
const findings = [];
const snapshot = mkdtempSync(join(tmpdir(), 'job-radar-scan-'));
let exitCode = 0;

try {
  for (const path of files) {
    const buffer = readFile(path);
    if (buffer === null) continue;
    findings.push(...checkFile(path, buffer.toString('utf8'), { denylist }));
    const target = join(snapshot, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, buffer);
  }

  console.log(`Scanned ${files.length} file(s) (${mode}), denylist terms: ${denylist.length}.`);
  if (findings.length > 0) {
    exitCode = 1;
    console.error(`\nCustom checks: ${findings.length} finding(s)`);
    for (const { path, line, rule, excerpt } of findings) {
      console.error(`  ${path}${line ? `:${line}` : ''}  [${rule}]  ${excerpt}`);
    }
  } else {
    console.log('Custom checks: clean.');
  }

  if (customOnly) {
    console.log('gitleaks: SKIPPED (--custom-only). This is not a complete scan.');
    exitCode = exitCode || 3;
  } else if (files.length > 0) {
    const result = runGitleaks(snapshot);
    if (result === null) {
      console.error('gitleaks: NOT AVAILABLE (no gitleaks binary, Docker not running). Scan incomplete.');
      exitCode = exitCode || 2;
    } else if (result.status !== 0) {
      console.error('gitleaks: findings or error, see output above.');
      exitCode = exitCode || 1;
    } else {
      console.log('gitleaks: clean.');
    }
  }
} finally {
  rmSync(snapshot, { recursive: true, force: true });
}

console.log(exitCode === 0 ? '\nSCAN PASSED' : `\nSCAN FAILED (exit ${exitCode})`);
process.exit(exitCode);
