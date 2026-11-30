import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { parse } from 'yaml';
import * as plugin from 'bianim-skills';

const root = new URL('../../', import.meta.url);
const text = (path) => readFile(new URL(path, root), 'utf8');
const json = async (path) => JSON.parse(await text(path));

test('DSH bundle resolves its plugin and publishes the same skills as Claude and Codex', async () => {
  const pkg = await json('package.json');
  const patch = parse(await text(pkg.dsh.bundle.patch));
  assert.deepEqual(patch, [{ insert: [{ id: plugin.name, name: pkg.name }] }]);

  const expected = [];
  for (const bucket of ['engineering', 'productivity']) {
    const base = `skills/${bucket}`;
    for (const entry of await readdir(new URL(base, root), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const path = `./${base}/${entry.name}`;
      const raw = await text(`${path}/SKILL.md`);
      const [, header, body] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/u.exec(raw);
      expected.push({ path, meta: parse(header), content: body.trim() });
    }
  }
  const paths = expected.map(({ path }) => path).sort();
  const claude = await json('.claude-plugin/plugin.json');
  const codex = await json('.codex-plugin/plugin.json');
  assert.deepEqual(claude.skills, codex.skills);
  assert.deepEqual([...codex.skills].sort(), paths);
  assert.ok(expected.some(({ meta }) => meta.name === 'study'));

  let provider;
  plugin.apply({ skills: { registerProvider(factory) { provider = factory(); } } });
  const { candidates, complete } = await provider.list({});
  assert.equal(complete, true);
  assert.equal(candidates.length, expected.length);
  for (const { meta, content } of expected) {
    const candidate = candidates.find(({ name }) => name === meta.name);
    assert.equal(candidate.description, meta.description);
    assert.deepEqual(candidate.invocation, {
      modelInvocable: meta['disable-model-invocation'] !== true,
      userInvocable: meta['user-invocable'] !== false,
    });
    assert.equal((await provider.get(candidate, {})).content, content);
  }
});
