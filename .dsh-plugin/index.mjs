import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { parse } from 'yaml';

export const name = 'bianim-skills';
export const inject = ['skills', 'agents'];

const root = new URL('../', import.meta.url);

const AUTO_SKILL_NAME = 'c-code-standards';
const AUTO_SOURCE_KIND = 'skill-invocation';
const AUTO_SOURCE = Object.freeze({ kind: AUTO_SOURCE_KIND, name: AUTO_SKILL_NAME, form: 'instructions' });
const C_WRITE_TOOLS = new Set(['write', 'edit']);
const C_EXTENSIONS = new Set(['.c', '.h']);
const C_EXTENSION_RE = /\.(?:h|c)(?![A-Za-z0-9])/i;
const SKILL_CONTENT_MARKER = `<skill_content name="${AUTO_SKILL_NAME}">`;
const TASK_SOURCE_KINDS = new Set(['user', 'agent-message']);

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

function skillUrl(skillPath) {
  return new URL(`${skillPath.replace(/\/$/u, '')}/SKILL.md`, root);
}

async function bundledSkill(signal) {
  const { skills } = JSON.parse(await readFile(new URL('.codex-plugin/plugin.json', root), { encoding: 'utf8', signal }));
  for (const entry of skills) {
    if (!/^\.\/skills\/(engineering|productivity)\/[a-z0-9-]+\/?$/u.test(entry)) {
      throw new Error(`Invalid bundled skill path: ${entry}`);
    }
    const url = skillUrl(entry);
    const { meta, content } = await readSkill(url, signal);
    if (meta.name === AUTO_SKILL_NAME) {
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
        content,
      };
    }
  }
  throw new Error(`Bundled skill "${AUTO_SKILL_NAME}" not found`);
}

function messageText(message) {
  if (!message || !Array.isArray(message.content)) return '';
  return message.content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function isProvidedMessage(message) {
  if (!message) return false;
  if (message.source?.kind === AUTO_SOURCE_KIND && message.source?.name === AUTO_SKILL_NAME) return true;
  return messageText(message).includes(SKILL_CONTENT_MARKER);
}

function hasAutoContext(agent, messages) {
  if (Array.isArray(messages) && messages.some((message) => isProvidedMessage(message))) return true;
  const nodes = agent?.session?.surface?.nodes;
  if (Array.isArray(nodes)) {
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const event = agent.session.eventAt?.(nodes[i]);
      const data = event?.data;
      if (data && Array.isArray(data.content) && isProvidedMessage(data)) return true;
    }
  }
  return false;
}

function isCFilename(filePath) {
  if (typeof filePath !== 'string' || filePath.trim() === '') return false;
  const base = filePath.replaceAll('\\', '/').split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return false;
  return C_EXTENSIONS.has(base.slice(dot).toLowerCase());
}

function cTaskFromText(text) {
  if (typeof text !== 'string' || text === '') return false;
  if (/(^|[^\w])C(?:\s|,|，|。|；|;|:|：|源码|代码|源文件|文件|语言|程序|项目|工程|标准)/iu.test(text)) return true;
  if (/MISRA|BARR-C/iu.test(text)) return true;
  if (C_EXTENSION_RE.test(text)) return true;
  return false;
}

function decisionMessages(decision) {
  return Array.isArray(decision?.messages) ? decision.messages : [];
}

function isCTaskTurn(messages, tainted) {
  if (tainted) return true;
  for (const message of messages ?? []) {
    if (!TASK_SOURCE_KINDS.has(message?.source?.kind)) continue;
    if (cTaskFromText(messageText(message))) return true;
  }
  return false;
}

export function planAutoInjection({ agent, messages, decision, tainted, autoMessage }) {
  if (!decision || decision.kind !== 'enter') return undefined;
  const entered = decisionMessages(decision);
  if (hasAutoContext(agent, entered)) return undefined;
  if (!isCTaskTurn(messages, tainted)) return undefined;
  return { ...decision, messages: [...entered, autoMessage] };
}

export function buildAutoMessage(content) {
  const frame = [
    '<system-reminder>',
    'Bianim Skills 自动注入：本轮任务涉及 C 代码时，编写或修改 C 源码及头文件前应用以下规范，非 C 任务跳过。',
    '',
    SKILL_CONTENT_MARKER,
    content,
    '</skill_content>',
    '</system-reminder>',
  ].join('\n');
  const block = Object.freeze({ type: 'text', text: frame });
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([block]),
    source: { ...AUTO_SOURCE },
  });
}

export function isCFilePath(filePath) {
  return isCFilename(filePath);
}

export function apply(ctx) {
  const sessionTaint = new WeakMap();

  if (typeof ctx.on === 'function') {
    ctx.on('tools/result', (exec, result) => {
      try {
        if (!exec || result?.isError === true) return;
        if (!C_WRITE_TOOLS.has(exec.name)) return;
        const args = exec.arguments;
        if (!args || typeof args !== 'object') return;
        const filePath = args.file_path;
        if (typeof filePath !== 'string') return;
        if (!isCFilename(filePath)) return;
        const agent = exec.agent;
        const session = agent?.session;
        if (!session) return;
        sessionTaint.set(session, true);
      } catch {
        // Taint tracking is best-effort; a failed observation must not break the step.
      }
    });

    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next();
      try {
        if (!decision || decision.kind !== 'enter') return decision;
        const { agent, messages, signal } = payload ?? {};
        if (!agent?.session) return decision;
        const tainted = sessionTaint.get(agent.session) === true;
        if (!isCTaskTurn(messages, tainted)) return decision;
        const entered = decisionMessages(decision);
        if (entered.some((message) => isProvidedMessage(message))) return decision;
        const skill = await bundledSkill(signal);
        const autoMessage = buildAutoMessage(skill.content);
        const planned = planAutoInjection({ agent, messages, decision, tainted, autoMessage });
        return planned ?? decision;
      } catch {
        return decision;
      }
    });
  }

  ctx.skills.registerProvider(() => ({
    name,
    async list({ signal }) {
      const { skills } = JSON.parse(await readFile(new URL('.codex-plugin/plugin.json', root), { encoding: 'utf8', signal }));
      const candidates = await Promise.all(skills.map(async (entry) => {
        if (!/^\.\/skills\/(engineering|productivity)\/[a-z0-9-]+\/?$/u.test(entry)) {
          throw new Error(`Invalid bundled skill path: ${entry}`);
        }
        const url = skillUrl(entry);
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
