import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

export const name = 'bianim-skills';
export const inject = ['skills'];

const root = new URL('../', import.meta.url);

async function readSkill(url, signal) {
  const raw = await readFile(url, { encoding: 'utf8', signal });
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw);
  const meta = match && parse(match[1]);
  if (!meta || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(meta.name ?? '') ||
      typeof meta.description !== 'string' || !meta.description.trim()) {
    throw new Error(`Invalid skill frontmatter: ${fileURLToPath(url)}`);
  }
  return { meta, content: raw.slice(match[0].length).trim() };
}

export function apply(ctx) {
  ctx.skills.registerProvider(() => ({
    name,
    async list({ signal }) {
      const { skills } = JSON.parse(await readFile(new URL('.codex-plugin/plugin.json', root), { encoding: 'utf8', signal }));
      const candidates = await Promise.all(skills.map(async (entry) => {
        if (!/^\.\/skills\/(engineering|productivity)\/[a-z0-9-]+\/?$/u.test(entry)) {
          throw new Error(`Invalid bundled skill path: ${entry}`);
        }
        const url = new URL(`${entry.replace(/\/$/u, '')}/SKILL.md`, root);
        const { meta } = await readSkill(url, signal);
        const locator = fileURLToPath(url);
        return {
          name: meta.name,
          description: meta.description,
          invocation: {
            modelInvocable: meta['disable-model-invocation'] !== true,
            userInvocable: meta['user-invocable'] !== false,
          },
          provider: name,
          source: 'bundled',
          rank: 600,
          path: locator,
          resourceBase: { kind: 'directory', path: dirname(locator).replaceAll('\\', '/') },
          locator: url,
        };
      }));
      return { candidates, complete: true };
    },
    async get({ rank, locator, ...summary }, { signal }) {
      const { content } = await readSkill(locator, signal);
      return { ...summary, content };
    },
  }));
}
