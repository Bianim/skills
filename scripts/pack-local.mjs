#!/usr/bin/env node
// Packs throwaway local artifacts of the current working tree for personal
// trials on DeepSeek Harness (DSH), Codex and Claude Code. The source tree
// is never modified: copies are built in a unique temp directory, the copies
// of the manifests get a unique prerelease version (-local.<timestamp>),
// and the finished version directory lands in
// .local-dist/<full local version>/ with this layout:
//   bianim-skills-<version>.tgz   DSH bundle tarball (same content as before)
//   codex/                        Codex local marketplace
//     .agents/plugins/marketplace.json
//     plugins/bianim-skills/      Codex plugin root
//   claude/                       Claude Code plugin root (claude --plugin-dir)
// An existing version directory is never overwritten, and a failed publish
// removes the directory it claimed, leaving earlier versions untouched.

import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(repo, '.local-dist');

const HOOK_FILES = [
  'hooks.json',
  'c_code_standards_session_start.py',
  'c_code_standards_user_prompt.py',
  'c_code_standards_subagent_start.py',
  'c_code_standards_context.py',
];

export function localVersionFor(baseVersion, date = new Date()) {
  if (!/^\d+\.\d+\.\d+$/.test(baseVersion)) {
    throw new Error(`Expected a stable version in package.json, got "${baseVersion}".`);
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/.exec(date.toISOString());
  if (!match) throw new Error('Could not format the local build timestamp.');
  const stamp = `${match[1]}${match[2]}${match[3]}T${match[4]}${match[5]}${match[6]}${match[7]}`;
  return `${baseVersion}-local.${stamp}`;
}

export function claimPublishTarget(dest) {
  // Reserve the final tarball path atomically: 'wx' fails instead of
  // overwriting when the path already exists, so an existing package is
  // never replaced even if two runs land in the same millisecond.
  try {
    writeFileSync(dest, '', { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(
        `Refusing to overwrite an existing package: ${dest}. Re-run pack:local to mint a new version.`,
      );
    }
    throw error;
  }
}

export function publishTarball(packed, dest) {
  claimPublishTarget(dest);
  try {
    copyFileSync(packed, dest, 0);
    rmSync(packed, { force: true });
  } catch (error) {
    rmSync(dest, { force: true });
    throw error;
  }
  return dest;
}

export function setVersionField(source, version) {
  const updated = source.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`);
  if (JSON.parse(updated).version !== version) {
    throw new Error('Could not find a version field to replace.');
  }
  return updated;
}

export function resolveNpmCli(execPath = process.execPath, env = process.env) {
  if (env.npm_execpath) return env.npm_execpath;
  const dir = dirname(execPath);
  const candidates = [
    join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Could not locate npm-cli.js next to ${execPath}. ` +
    'Run this script through npm (npm run pack:local).',
  );
}

export function localLayout(baseDir, version) {
  const root = join(baseDir, version);
  return {
    root,
    tgz: join(root, `bianim-skills-${version}.tgz`),
    codex: join(root, 'codex'),
    claude: join(root, 'claude'),
  };
}

export function codexMarketplace() {
  return {
    name: 'bianim-local',
    plugins: [
      {
        name: 'bianim-skills',
        source: { source: 'local', path: './plugins/bianim-skills' },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
        category: 'Productivity',
      },
    ],
  };
}

export function claimVersionDir(dest) {
  // mkdir without recursive fails with EEXIST when the version directory is
  // already there, so an earlier local build is never overwritten.
  try {
    mkdirSync(dest);
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(
        `Refusing to overwrite an existing local build: ${dest}. Re-run pack:local to mint a new version.`,
      );
    }
    throw error;
  }
}

export function publishVersionDir(stagingRoot, baseDir, version) {
  const dest = join(baseDir, version);
  mkdirSync(baseDir, { recursive: true });
  claimVersionDir(dest);
  try {
    for (const entry of readdirSync(stagingRoot)) {
      cpSync(join(stagingRoot, entry), join(dest, entry), { recursive: true });
    }
  } catch (error) {
    // Roll back the directory claimed above; other versions stay untouched.
    rmSync(dest, { recursive: true, force: true });
    throw error;
  }
  return dest;
}

function runNode(args, cwd) {
  execFileSync(process.execPath, args, { cwd, stdio: 'inherit' });
}

function copyEntry(from, to) {
  const stat = statSync(from);
  if (stat.isDirectory()) {
    cpSync(from, to, { recursive: true });
  } else {
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
}

function copyRequired(from, to) {
  if (!existsSync(from)) throw new Error(`Required source file is missing: ${from}`);
  copyEntry(from, to);
}

export function bundledSkillPaths(repoDir) {
  const manifest = JSON.parse(readFileSync(join(repoDir, '.codex-plugin', 'plugin.json'), 'utf8'));
  const skills = manifest.skills ?? [];
  for (const entry of skills) {
    if (!/^\.\/skills\/(engineering|productivity)\/[a-z0-9-]+\/?$/u.test(entry)) {
      throw new Error(`Invalid bundled skill path: ${entry}`);
    }
  }
  return skills.map((entry) => entry.replace(/^\.\//, '').replace(/\/$/, ''));
}

export function copyPlatformPlugin(repoDir, destDir, platform, version) {
  const manifestRel =
    platform === 'codex' ? join('.codex-plugin', 'plugin.json') : join('.claude-plugin', 'plugin.json');
  const manifestFrom = join(repoDir, manifestRel);
  if (!existsSync(manifestFrom)) throw new Error(`Required source file is missing: ${manifestFrom}`);

  const skillPaths = bundledSkillPaths(repoDir);
  mkdirSync(destDir, { recursive: true });

  // Manifest copy with the local version; the source manifest is untouched.
  mkdirSync(join(destDir, dirname(manifestRel)), { recursive: true });
  writeFileSync(
    join(destDir, manifestRel),
    setVersionField(readFileSync(manifestFrom, 'utf8'), version),
  );

  if (platform === 'claude') {
    copyRequired(
      join(repoDir, '.claude-plugin', 'marketplace.json'),
      join(destDir, '.claude-plugin', 'marketplace.json'),
    );
  }

  const buckets = new Set();
  for (const skillPath of skillPaths) {
    copyRequired(join(repoDir, skillPath), join(destDir, skillPath));
    buckets.add(skillPath.split('/')[1]);
  }
  for (const bucket of buckets) {
    copyRequired(
      join(repoDir, 'skills', bucket, 'README.md'),
      join(destDir, 'skills', bucket, 'README.md'),
    );
  }

  for (const asset of ['icon.svg', 'icon-512.png']) {
    copyRequired(join(repoDir, 'assets', asset), join(destDir, 'assets', asset));
  }
  for (const hook of HOOK_FILES) {
    copyRequired(join(repoDir, 'hooks', hook), join(destDir, 'hooks', hook));
  }
  for (const extra of ['README.md', 'LICENSE', 'LICENSE.md']) {
    const from = join(repoDir, extra);
    if (existsSync(from)) copyEntry(from, join(destDir, extra));
  }
  return destDir;
}

function buildDshTarball(npmCli, pkg, version, stagingRoot, tempRoot) {
  const srcDir = join(tempRoot, 'dsh-src');
  mkdirSync(srcDir, { recursive: true });
  for (const entry of pkg.files ?? []) {
    const from = join(repo, entry);
    if (!existsSync(from)) throw new Error(`package.json "files" entry is missing: ${entry}`);
    copyEntry(from, join(srcDir, entry));
  }
  for (const extra of ['README.md', 'LICENSE', 'LICENSE.md']) {
    const from = join(repo, extra);
    if (existsSync(from) && !existsSync(join(srcDir, extra))) copyEntry(from, join(srcDir, extra));
  }

  writeFileSync(join(srcDir, 'package.json'), `${JSON.stringify({ ...pkg, version }, null, 2)}\n`);

  const codexManifest = join(srcDir, '.codex-plugin', 'plugin.json');
  if (existsSync(codexManifest)) {
    writeFileSync(
      codexManifest,
      setVersionField(readFileSync(codexManifest, 'utf8'), version),
    );
  }

  runNode([npmCli, 'pack', '--ignore-scripts'], srcDir);
  const packed = join(srcDir, `${pkg.name}-${version}.tgz`);
  if (!existsSync(packed)) throw new Error(`npm pack did not produce ${packed}.`);
  return publishTarball(packed, join(stagingRoot, basename(packed)));
}

function main() {
  // Run the project's test command as-is so the checks never drift from
  // `npm test` (version sync check plus every scripts/tests/*.test.mjs).
  const npmCli = resolveNpmCli();
  runNode([npmCli, 'test'], repo);

  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
  const version = localVersionFor(pkg.version);

  const tempRoot = mkdtempSync(join(tmpdir(), 'bianim-skills-pack-'));
  try {
    const stagingRoot = join(tempRoot, 'out');
    mkdirSync(stagingRoot, { recursive: true });

    buildDshTarball(npmCli, pkg, version, stagingRoot, tempRoot);

    const codexMarket = join(stagingRoot, 'codex');
    mkdirSync(join(codexMarket, '.agents', 'plugins'), { recursive: true });
    writeFileSync(
      join(codexMarket, '.agents', 'plugins', 'marketplace.json'),
      `${JSON.stringify(codexMarketplace(), null, 2)}\n`,
    );
    copyPlatformPlugin(repo, join(codexMarket, 'plugins', 'bianim-skills'), 'codex', version);

    copyPlatformPlugin(repo, join(stagingRoot, 'claude'), 'claude', version);

    const layout = localLayout(distDir, version);
    publishVersionDir(stagingRoot, distDir, version);

    console.log(`本地三端产物已生成，版本 ${version}，未覆盖任何已有本地版本。`);
    console.log(`LOCAL_TGZ=${layout.tgz}`);
    console.log(`LOCAL_CODEX_DIR=${layout.codex}`);
    console.log(`LOCAL_CLAUDE_DIR=${layout.claude}`);
    console.log('DeepSeek Harness：在侧栏「插件」中选择「添加插件」，填入下面 tgz 的绝对路径安装，再点「立即启用」；若已装同名 bianim-skills，先卸载它再装本地包。');
    console.log(`  ${layout.tgz}`);
    console.log('Codex：先添加本地市场，再安装插件（市场根目录如下，插件在 plugins/bianim-skills 子目录）：');
    console.log(`  codex plugin marketplace add "${layout.codex}"`);
    console.log('  codex plugin add bianim-skills@bianim-local');
    console.log('Claude Code：以插件目录方式启动，目录与市场根无关：');
    console.log(`  claude --plugin-dir "${layout.claude}"`);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(`pack:local stopped: ${error.message}`);
    process.exitCode = 1;
  }
}
