import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const versionFiles = ['.changeset', 'CHANGELOG.md', 'package.json', 'package-lock.json',
  '.claude-plugin/plugin.json', '.codex-plugin/plugin.json'];
const readJson = (file) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const run = (command, ...args) => execFileSync(command, args, { cwd, stdio: 'inherit' });
const node = (...args) => run(process.execPath, ...args);

try {
  if (git('status', '--porcelain') || !git('branch', '--show-current')) {
    throw new Error('Run this command on a branch with a clean working tree and index.');
  }
  for (const state of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']) {
    const path = git('rev-parse', '--git-path', state);
    if (existsSync(resolve(cwd, path))) throw new Error('Finish the current Git operation first.');
  }
  git('var', 'GIT_AUTHOR_IDENT');
  git('var', 'GIT_COMMITTER_IDENT');
  const previous = readJson('package.json').version;
  const head = git('rev-parse', 'HEAD');
  node(require.resolve('@changesets/cli/bin.js'), 'version');
  const { name, version } = readJson('package.json');
  if (version === previous) {
    if (git('status', '--porcelain')) throw new Error('Changesets changed files without bumping the package version.');
    console.log('No pending version bump. Nothing committed or tagged.');
  } else {
    const tag = `v${version}`;
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Expected a stable version, got ${version}.`);
    if (git('tag', '--list', tag)) throw new Error(`Tag ${tag} already exists.`);
    if (git('rev-parse', 'HEAD') !== head) throw new Error('HEAD changed while preparing the release.');

    const lock = readJson('package-lock.json');
    if (lock.name !== name || lock.packages?.['']?.name !== name) throw new Error('Unexpected npm lockfile root.');
    lock.version = lock.packages[''].version = version;
    writeFileSync(new URL('../package-lock.json', import.meta.url), `${JSON.stringify(lock, null, 2)}\n`);
    node('scripts/sync-plugin-version.mjs');
    node('scripts/sync-plugin-version.mjs', '--check');
    node('--test', 'scripts/tests/dsh.test.mjs');
    run('git', 'add', '-A', '--', ...versionFiles);
    run('git', 'diff', '--cached', '--check');
    run('git', 'commit', '-m', `V${version}`);
    run('git', 'tag', '-a', tag, '-m', `V${version}`);
    console.log(`Created V${version} and ${tag}. Push the branch and the tag when ready.`);
  }
} catch (error) {
  console.error(`Version preparation stopped: ${error.message}\nCheck git status and git log before retrying. Nothing was pushed.`);
  process.exitCode = 1;
}
