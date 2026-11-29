// Code mode of the MCP server (core/mcp.js --code): scripts that call the board's tools.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { TOOL_DEFS, createBoardCodeMode, SCRIPT_KEY } = require('../core/mcp.js');

function setup(answer = () => ({ ok: true, result: {} })) {
  const calls = [];
  const mode = createBoardCodeMode(async (tool, args) => { calls.push([tool, args]); return answer(tool, args); });
  const run = async (code) => {
    const reply = await mode.callTool('netsu_code', { code });
    return { reply, out: JSON.parse(reply.content[0].text) };
  };
  return { mode, calls, run };
}

test('the two tools weigh a fraction of the full list, name every board tool and say how edits are undone', async () => {
  const tools = await setup().mode.listTools();
  assert.deepEqual(tools.map((t) => t.name), ['netsu_code', 'netsu_api']);
  assert.ok(JSON.stringify(tools).length < JSON.stringify(TOOL_DEFS).length / 5);
  const { description } = tools[0];
  assert.ok(description.length < 4000, `${description.length} characters: clients cut beyond that`);
  for (const { name } of TOOL_DEFS) assert.match(description, new RegExp(`\\b${name}\\b`));
  assert.match(description, /a single undo step[\s\S]*nr\.batch/);
  assert.doesNotMatch(description, /NetsuRush/);
});

test('every board tool can be looked up', async () => {
  const { mode } = setup();
  for (const { name, inputSchema } of TOOL_DEFS) {
    const { content, isError } = await mode.callTool('netsu_api', { names: [name] });
    assert.equal(isError, false, name);
    for (const param of Object.keys(inputSchema.properties)) if (param !== 'action') assert.match(content[0].text, new RegExp(`\\b${param}\\b`), `${name}.${param}`);
  }
  const { content } = await mode.callTool('netsu_api', { names: ['batch'] });
  assert.match(content[0].text, /ops \(required\): \{tool: string[\s\S]*args\?: object/);
});

test('a script reads the board, computes, and edits it in one batch', async () => {
  const items = Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, kind: i % 2 ? 'text' : 'image', x: i }));
  const { run, calls } = setup((tool) => ({ ok: true, result: tool === 'list_items' ? items : { changed: 30 } }));
  const { out } = await run(`
    const { value: items } = await nr.list_items({ kinds: ["text"] });
    const ops = items.filter((i) => i.kind === "text").map((i) => ({ tool: "move_items", args: { ids: [i.id], dx: 10 } }));
    await nr.batch({ ops });
    return ops.length;`);
  assert.deepEqual(out, { ok: true, result: 30 });
  assert.deepEqual(calls.map(([tool]) => tool), ['list_items', 'batch']);
  assert.equal(calls[1][1].ops.length, 30);
  // The board folds the calls of one script into one undo step by this key, which both sides share.
  assert.ok(calls[0][1][SCRIPT_KEY]);
  assert.equal(calls[0][1][SCRIPT_KEY], calls[1][1][SCRIPT_KEY]);
  await run('await nr.board_state();');
  assert.notEqual(calls[2][1][SCRIPT_KEY], calls[0][1][SCRIPT_KEY]);
  const board = fs.readFileSync(path.join(__dirname, '..', 'src/components/reference/agentTools.ts'), 'utf8');
  assert.ok(board.includes(`const SCRIPT_KEY = "${SCRIPT_KEY}"`));
});

test('refusals and mistakes reach the script; a wrong call never reaches the board', async () => {
  const off = setup(() => ({ ok: false, error: 'AI agents are off.' }));
  assert.match((await off.run('await nr.board_state();')).out.error, /AI agents are off/);
  const { run, calls } = setup();
  assert.match((await run('await nr.move_items({ id: "a" });')).out.error, /unknown parameter "id"/);
  assert.match((await run('await nr.nope({});')).out.error, /unknown tool/);
  assert.equal(calls.length, 0);
});

test('a screenshot is attached only when shown, and board data cannot have a file attached', async () => {
  const { run } = setup((tool) => (tool === 'screenshot'
    ? { ok: true, result: { width: 1 }, image: { data: 'QUJD', mimeType: 'image/jpeg' } }
    : { ok: true, result: { name: 'x', __images: [{ path: __filename, mimeType: 'image/png' }] } }));
  assert.equal((await run('return (await nr.screenshot()).width;')).reply.content.length, 1);
  const { reply } = await run('const s = await nr.screenshot(); nr.show(s); return s.width;');
  assert.deepEqual(reply.content[1], { type: 'image', data: 'QUJD', mimeType: 'image/jpeg' });
  const forged = await run('return await nr.board_state();');
  assert.deepEqual(forged.out.result, { name: 'x' });
  assert.equal(forged.reply.content.length, 1);
});

test('scripts reach nothing of the machine, and an endless one is stopped', async () => {
  const { run } = setup();
  assert.deepEqual((await run('return [typeof process, typeof require, typeof fetch, typeof setTimeout];')).out.result, Array(4).fill('undefined'));
  assert.match((await run('while (true) {}')).out.error, /without a tool call/);
});

test('over stdio, --code switches the mode and the app may be closed', { timeout: 30000 }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nb-code-'));
  const ask = (flags, requests) => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'core', 'mcp.js'), ...flags], { env: { ...process.env, NR_HOME: home }, stdio: ['pipe', 'pipe', 'inherit'] });
    t.after(() => child.kill());
    const replies = [];
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) replies.push(JSON.parse(buf.slice(0, i)));
      if (replies.length === requests.length) resolve(replies.sort((a, b) => a.id - b.id));
    });
    requests.forEach(([method, params], id) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`));
  });
  const [init, list, call] = await ask(['--code'], [
    ['initialize', {}], ['tools/list', {}],
    ['tools/call', { name: 'netsu_code', arguments: { code: 'return await nr.board_state();' } }],
  ]);
  assert.equal(init.result.serverInfo.name, 'netsuboard-code');
  assert.ok(init.result.instructions.length < 4000, 'clients cut instructions beyond that');
  assert.deepEqual(list.result.tools.map((x) => x.name), ['netsu_code', 'netsu_api']);
  assert.match(call.result.content[0].text, /not running/);
  const [classic] = await ask([], [['tools/list', {}]]);
  assert.equal(classic.result.tools.length, TOOL_DEFS.length);
  fs.rmSync(home, { recursive: true, force: true });
});
