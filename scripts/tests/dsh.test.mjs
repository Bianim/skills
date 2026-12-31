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

function fakeAgent(nodes = [], events = new Map()) {
  return {
    session: {
      surface: { nodes },
      eventAt(seq) {
        return events.get(seq);
      },
    },
  };
}

function userMsg(text, source = { kind: 'user' }) {
  return { role: 'user', content: [{ type: 'text', text }], source };
}

function captureApply() {
  const handlers = new Map();
  const ctx = {
    on(name, handler) {
      handlers.set(name, handler);
    },
    skills: {
      registerProvider(factory) {
        factory();
      },
    },
  };
  plugin.apply(ctx);
  return handlers;
}

test('auto injection targets C tasks and skips unrelated turns', () => {
  const autoMessage = plugin.buildAutoMessage('norm');

  const cAgent = fakeAgent();
  const cMsgs = [userMsg('帮我修改 C 代码中的函数')];
  const cPlanned = plugin.planAutoInjection({
    agent: cAgent,
    messages: cMsgs,
    decision: { kind: 'enter', messages: cMsgs },
    tainted: false,
    autoMessage,
  });
  assert.ok(cPlanned);
  assert.equal(cPlanned.messages.at(-1), autoMessage);

  const plainAgent = fakeAgent();
  const plainMsgs = [userMsg('今天天气怎么样')];
  assert.equal(plugin.planAutoInjection({
    agent: plainAgent,
    messages: plainMsgs,
    decision: { kind: 'enter', messages: plainMsgs },
    tainted: false,
    autoMessage,
  }), undefined);
});

test('auto injection does not duplicate when context already present', () => {
  const autoMessage = plugin.buildAutoMessage('norm');
  const entered = [userMsg('hi'), plugin.buildAutoMessage('old')];
  const agent = fakeAgent();
  assert.equal(plugin.planAutoInjection({
    agent,
    messages: [userMsg('修改 C 代码')],
    decision: { kind: 'enter', messages: entered },
    tainted: false,
    autoMessage,
  }), undefined);

  const historyAgent = fakeAgent([7], new Map([[7, { type: 'user/message', data: plugin.buildAutoMessage('old') }]]));
  assert.equal(plugin.planAutoInjection({
    agent: historyAgent,
    messages: [userMsg('修改 C 代码')],
    decision: { kind: 'enter', messages: [userMsg('修改 C 代码')] },
    tainted: false,
    autoMessage,
  }), undefined);
});

test('auto injection respects reject decisions', () => {
  const autoMessage = plugin.buildAutoMessage('norm');
  assert.equal(plugin.planAutoInjection({
    agent: fakeAgent(),
    messages: [userMsg('修改 C 代码')],
    decision: { kind: 'reject' },
    tainted: false,
    autoMessage,
  }), undefined);
});

test('C file path detection covers headers and C++ variants', () => {
  assert.equal(plugin.isCFilePath('src/main.c'), true);
  assert.equal(plugin.isCFilePath('include/foo.h'), true);
  assert.equal(plugin.isCFilePath('include/foo.hpp'), false);
  assert.equal(plugin.isCFilePath('src/app.cpp'), false);
  assert.equal(plugin.isCFilePath('README.md'), false);
  assert.equal(plugin.isCFilePath('script.py'), false);
});

test('task detection rejects isolated letter, C++, Doxygen-only and extension-only prose', () => {
  const autoMessage = plugin.buildAutoMessage('norm');
  const cases = [
    '选方案 C',
    '帮我修改 C++ 代码',
    '给模块补上 Doxygen 注释',
    '请阅读 example.com 说明',
  ];
  for (const text of cases) {
    const msgs = [userMsg(text)];
    assert.equal(plugin.planAutoInjection({
      agent: fakeAgent(),
      messages: msgs,
      decision: { kind: 'enter', messages: msgs },
      tainted: false,
      autoMessage,
    }), undefined, text);
  }
});

test('agent-message tasks trigger on the subagent first step and on relay', async () => {
  const handlers = captureApply();
  const preStep = handlers.get('agent/pre-step');

  const firstMsgs = [userMsg('完成任务：按 c-code-standards 修改 src/main.c', { kind: 'agent-message' })];
  const firstDecision = await preStep(
    { agent: fakeAgent(), messages: firstMsgs, signal: undefined },
    async () => ({ kind: 'enter', messages: firstMsgs }),
  );
  assert.equal(firstDecision.messages.length, firstMsgs.length + 1);
  assert.equal(firstDecision.messages.at(-1).source.kind, 'skill-invocation');

  const relayMsgs = [userMsg('转发任务：修改 C 代码中的函数', { kind: 'agent-message', form: 'relay' })];
  const relayDecision = await preStep(
    { agent: fakeAgent(), messages: relayMsgs, signal: undefined },
    async () => ({ kind: 'enter', messages: relayMsgs }),
  );
  assert.equal(relayDecision.messages.length, relayMsgs.length + 1);
});

test('pre-step listener appends auto context for C turns only', async () => {
  const handlers = captureApply();
  const preStep = handlers.get('agent/pre-step');
  assert.equal(typeof preStep, 'function');

  const agent = fakeAgent();
  const cMsgs = [userMsg('帮我审查 C 代码')];
  const cDecision = await preStep(
    { agent, messages: cMsgs, signal: undefined },
    async () => ({ kind: 'enter', messages: cMsgs }),
  );
  assert.equal(cDecision.kind, 'enter');
  assert.equal(cDecision.messages.length, cMsgs.length + 1);
  const last = cDecision.messages.at(-1);
  assert.equal(last.source.kind, 'skill-invocation');
  assert.equal(last.source.name, 'c-code-standards');
  assert.match(last.content[0].text, /MISRA C:2012/);

  const plainMsgs = [userMsg('今天天气怎么样')];
  const plainDecision = await preStep(
    { agent: fakeAgent(), messages: plainMsgs, signal: undefined },
    async () => ({ kind: 'enter', messages: plainMsgs }),
  );
  assert.equal(plainDecision.messages.length, plainMsgs.length);
});

test('tools/result taints the session only for successful C file tools', async () => {
  const handlers = captureApply();
  const toolsResult = handlers.get('tools/result');
  const preStep = handlers.get('agent/pre-step');
  assert.equal(typeof toolsResult, 'function');

  const session = {};
  const agent = { session, surface: { nodes: [] }, eventAt: () => undefined };
  toolsResult(
    { name: 'write', arguments: { file_path: 'src/app.c' }, agent },
    { isError: false },
  );
  const msgs = [userMsg('继续处理')];
  const decision = await preStep(
    { agent, messages: msgs, signal: undefined },
    async () => ({ kind: 'enter', messages: msgs }),
  );
  assert.equal(decision.messages.length, msgs.length + 1);

  const session2 = { surface: { nodes: [] } };
  const agent2 = { session: session2, surface: { nodes: [] }, eventAt: () => undefined };
  session2.surface = agent2.surface;
  toolsResult(
    { name: 'write', arguments: { file_path: 'README.md' }, agent: agent2 },
    { isError: false },
  );
  const decision2 = await preStep(
    { agent: agent2, messages: msgs, signal: undefined },
    async () => ({ kind: 'enter', messages: msgs }),
  );
  assert.equal(decision2.messages.length, msgs.length);

  const session3 = { surface: { nodes: [] }, eventAt: () => undefined };
  const agent3 = { session: session3, surface: session3.surface, eventAt: session3.eventAt };
  toolsResult(
    { name: 'edit', arguments: { file_path: 'src/bad.c' }, agent: agent3 },
    { isError: true },
  );
  const decision3 = await preStep(
    { agent: agent3, messages: msgs, signal: undefined },
    async () => ({ kind: 'enter', messages: msgs }),
  );
  assert.equal(decision3.messages.length, msgs.length);
});

test('auto injection skips when the entered batch already carries the skill', async () => {
  const handlers = captureApply();
  const preStep = handlers.get('agent/pre-step');
  const skillMsg = {
    role: 'user',
    content: [{ type: 'text', text: '<skill_content name="c-code-standards">x</skill_content>' }],
    source: { kind: 'skill-invocation', name: 'c-code-standards', form: 'instructions' },
  };
  const msgs = [userMsg('修改 C 代码'), skillMsg];
  const decision = await preStep(
    { agent: fakeAgent(), messages: [userMsg('修改 C 代码')], signal: undefined },
    async () => ({ kind: 'enter', messages: msgs }),
  );
  assert.equal(decision.messages.length, msgs.length);
});

test('tools/result does not taint on read-only access to C files', async () => {
  const handlers = captureApply();
  const toolsResult = handlers.get('tools/result');
  const preStep = handlers.get('agent/pre-step');

  const session = { surface: { nodes: [] }, eventAt: () => undefined };
  const agent = { session, surface: session.surface, eventAt: session.eventAt };
  toolsResult(
    { name: 'read', arguments: { file_path: 'src/app.c' }, agent },
    { isError: false },
  );
  const msgs = [userMsg('继续处理')];
  const decision = await preStep(
    { agent, messages: msgs, signal: undefined },
    async () => ({ kind: 'enter', messages: msgs }),
  );
  assert.equal(decision.messages.length, msgs.length);
});

test('non-C turns skip the history scan', async () => {
  const handlers = captureApply();
  const preStep = handlers.get('agent/pre-step');
  let scanned = false;
  const agent = {
    session: {
      surface: { nodes: [1] },
      eventAt() {
        scanned = true;
        return undefined;
      },
    },
  };
  const msgs = [userMsg('今天天气怎么样')];
  const decision = await preStep(
    { agent, messages: msgs, signal: undefined },
    async () => ({ kind: 'enter', messages: msgs }),
  );
  assert.equal(decision.messages.length, msgs.length);
  assert.equal(scanned, false);
});
