import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  claimPublishTarget,
  claimVersionDir,
  codexMarketplace,
  copyPlatformPlugin,
  localLayout,
  localVersionFor,
  publishTarball,
  publishVersionDir,
  resolveNpmCli,
  setVersionField,
} from '../pack-local.mjs';

const repo = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

test('localVersionFor appends a -local.<timestamp> prerelease to a stable version', () => {
  const version = localVersionFor('0.4.0', new Date('2026-12-30T17:36:41.123Z'));
  assert.equal(version, '0.4.0-local.20261230T173641123');
  assert.match(version, /^\d+\.\d+\.\d+-local\.\d{8}T\d{6}\d{3}$/);
  assert.notEqual(
    localVersionFor('0.4.0', new Date('2026-12-30T17:36:41.123Z')),
    localVersionFor('0.4.0', new Date('2026-12-30T17:36:41.124Z')),
  );
});

test('localVersionFor rejects versions that are not stable semver triples', () => {
  assert.throws(() => localVersionFor('0.4.0-local.1'), /stable version/);
  assert.throws(() => localVersionFor('1.0'), /stable version/);
});

test('setVersionField rewrites only the version value', () => {
  const source = '{\n  "name": "x",\n  "version": "0.4.0",\n  "skills": []\n}\n';
  const updated = setVersionField(source, '0.4.0-local.20261230T173641123');
  assert.equal(JSON.parse(updated).version, '0.4.0-local.20261230T173641123');
  assert.equal(JSON.parse(updated).name, 'x');
  assert.throws(() => setVersionField('{"name": "x"}', '1.0.0'), /version field/);
});

test('resolveNpmCli prefers npm_execpath, otherwise finds npm next to node', () => {
  assert.equal(resolveNpmCli('/fake/node', { npm_execpath: '/fake/npm-cli.js' }), '/fake/npm-cli.js');
  assert.match(resolveNpmCli(process.execPath, {}), /npm-cli\.js$/);
});

test('publishTarball claims the target exclusively and never overwrites an existing package', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pack-local-test-'));
  try {
    const packed = join(dir, 'packed.tgz');
    const dest = join(dir, 'dest.tgz');
    writeFileSync(packed, 'new-bytes');
    assert.equal(publishTarball(packed, dest), dest);
    assert.equal(readFileSync(dest, 'utf8'), 'new-bytes');
    assert.throws(() => claimPublishTarget(dest), /Refusing to overwrite/);
    const again = join(dir, 'again.tgz');
    writeFileSync(again, 'other-bytes');
    assert.throws(() => publishTarball(again, dest), /Refusing to overwrite/);
    assert.equal(readFileSync(dest, 'utf8'), 'new-bytes');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('npm test runs every scripts/tests file including this one', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.match(pkg.scripts.test, /scripts\/tests\/pack-local\.test\.mjs/);
  assert.match(pkg.scripts.test, /scripts\/tests\/dsh\.test\.mjs/);
});

test('localLayout puts all three artifacts under one full-version directory', () => {
  const layout = localLayout('/dist', '0.4.0-local.20261230T173641123');
  for (const path of [layout.root, layout.tgz, layout.codex, layout.claude]) {
    assert.ok(path.startsWith(join('/dist', '0.4.0-local.20261230T173641123')));
  }
  assert.match(layout.tgz, /bianim-skills-0\.4\.0-local\.20261230T173641123\.tgz$/);
  assert.match(layout.codex, /codex$/);
  assert.match(layout.claude, /claude$/);
});

test('codexMarketplace matches the required local market shape', () => {
  assert.deepEqual(codexMarketplace(), {
    name: 'bianim-local',
    plugins: [
      {
        name: 'bianim-skills',
        source: { source: 'local', path: './plugins/bianim-skills' },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
        category: 'Productivity',
      },
    ],
  });
});

test('claimVersionDir refuses an existing version directory', () => {
  const base = mkdtempSync(join(tmpdir(), 'pack-local-test-'));
  try {
    const staging = join(base, 'staging');
    mkdirSync(staging, { recursive: true });
    writeFileSync(join(staging, 'marker.txt'), 'built');
    const destBase = join(base, 'dist');
    publishVersionDir(staging, destBase, '0.4.0-local.1');
    const versionDir = join(destBase, '0.4.0-local.1');
    assert.equal(readFileSync(join(versionDir, 'marker.txt'), 'utf8'), 'built');
    assert.throws(() => claimVersionDir(versionDir), /Refusing to overwrite/);
    assert.throws(() => publishVersionDir(staging, destBase, '0.4.0-local.1'), /Refusing to overwrite/);
    assert.equal(readFileSync(join(versionDir, 'marker.txt'), 'utf8'), 'built');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('publishVersionDir removes the claimed directory when copying fails', () => {
  const base = mkdtempSync(join(tmpdir(), 'pack-local-test-'));
  try {
    // Staging root does not exist, so copying fails after the claim.
    const staging = join(base, 'missing-staging');
    const destBase = join(base, 'dist');
    assert.throws(() => publishVersionDir(staging, destBase, '0.4.0-local.2'));
    assert.equal(existsSync(join(destBase, '0.4.0-local.2')), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('copyPlatformPlugin builds complete codex and claude plugin roots with the local version', () => {
  const version = '0.4.0-local.20261230T173641123';
  const dir = mkdtempSync(join(tmpdir(), 'pack-local-test-'));
  try {
    const codexDest = join(dir, 'codex-plugin');
    copyPlatformPlugin(repo, codexDest, 'codex', version);
    const codexManifest = JSON.parse(readFileSync(join(codexDest, '.codex-plugin', 'plugin.json'), 'utf8'));
    const sourceManifest = JSON.parse(readFileSync(join(repo, '.codex-plugin', 'plugin.json'), 'utf8'));
    assert.equal(codexManifest.version, version);
    assert.deepEqual(codexManifest.skills, sourceManifest.skills);
    for (const skill of sourceManifest.skills) {
      const rel = skill.replace(/^\.\//, '');
      assert.equal(existsSync(join(codexDest, rel, 'SKILL.md')), true, `${rel}/SKILL.md`);
    }
    assert.equal(existsSync(join(codexDest, 'assets', 'icon.svg')), true);
    assert.equal(existsSync(join(codexDest, 'assets', 'icon-512.png')), true);
    assert.equal(existsSync(join(codexDest, 'hooks', 'hooks.json')), true);
    assert.equal(existsSync(join(codexDest, 'README.md')), true);
    assert.equal(sourceManifest.version, '0.4.0');

    const claudeDest = join(dir, 'claude-plugin');
    copyPlatformPlugin(repo, claudeDest, 'claude', version);
    const claudeManifest = JSON.parse(readFileSync(join(claudeDest, '.claude-plugin', 'plugin.json'), 'utf8'));
    assert.equal(claudeManifest.version, version);
    assert.deepEqual(claudeManifest.skills, sourceManifest.skills);
    assert.equal(existsSync(join(claudeDest, '.claude-plugin', 'marketplace.json')), true);
    assert.equal(existsSync(join(claudeDest, 'assets', 'icon-512.png')), true);
    assert.equal(existsSync(join(claudeDest, 'hooks', 'hooks.json')), true);
    for (const skill of sourceManifest.skills) {
      const rel = skill.replace(/^\.\//, '');
      assert.equal(existsSync(join(claudeDest, rel, 'SKILL.md')), true, `${rel}/SKILL.md`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
