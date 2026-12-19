// AI through OpenRouter (open-source models): which service is used, the requests sent, and the answers and errors.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.DB_FILE = ':memory:';
process.env.EMAIL_PROVIDER = 'log';
process.env.NODE_ENV = 'test';
process.env.OPENROUTER_API_KEY = 'or-test-key';
const { server } = await import('../server/index.js');
const { aiProvider, aiModel, aiEnabled, OPENROUTER_DEFAULT_MODEL } = await import('../server/ai.js');

// A fake OpenRouter that records requests and answers with whatever `reply` says.
const sent = [];
let reply = { status: 200, body: {} };
const fake = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    sent.push({ url: req.url, headers: req.headers, body: JSON.parse(b) });
    if (reply.hang) return; // never answers
    res.statusCode = reply.status;
    res.setHeader('content-type', 'application/json');
    res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
  });
});
const answer = (content, finish = 'stop') => ({ status: 200, body: { choices: [{ message: { role: 'assistant', content }, finish_reason: finish }], usage: { prompt_tokens: 900, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 800 } } } });

let base;
before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  await new Promise((r) => fake.listen(0, r));
  process.env.OPENROUTER_API_URL = `http://localhost:${fake.address().port}/api/v1/chat/completions`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await new Promise((r) => fake.close(r));
});

function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
}

test('which AI service and model are used', () => {
  const keep = { ...process.env };
  try {
    assert.equal(aiProvider(), 'openrouter');
    assert.equal(aiModel(), OPENROUTER_DEFAULT_MODEL);
    assert.match(OPENROUTER_DEFAULT_MODEL, /:free$/, 'the default costs nothing');
    process.env.AI_MODEL = 'claude-sonnet-5-5';
    assert.equal(aiModel(), OPENROUTER_DEFAULT_MODEL, 'a Claude name left in .env is not sent to OpenRouter');
    process.env.AI_MODEL = 'z-ai/glm-5.3:free';
    assert.equal(aiModel(), 'z-ai/glm-5.3:free');
    process.env.ANTHROPIC_API_KEY = 'x';
    assert.equal(aiProvider(), 'openrouter', 'OpenRouter wins when both keys are set');
    process.env.AI_PROVIDER = 'anthropic';
    assert.equal(aiProvider(), 'anthropic');
    delete process.env.AI_MODEL;
    assert.equal(aiModel(), 'claude-sonnet-5-5');
    process.env.AI_PROVIDER = 'openrouter';
    delete process.env.OPENROUTER_API_KEY;
    assert.equal(aiProvider(), '');
    assert.equal(aiEnabled(), false, 'asking for a service without its key leaves AI off');
  } finally {
    for (const k of ['AI_MODEL', 'AI_PROVIDER', 'ANTHROPIC_API_KEY']) delete process.env[k];
    Object.assign(process.env, { OPENROUTER_API_KEY: keep.OPENROUTER_API_KEY });
  }
});

const ana = client();
let boardId;

test('Ask: the board text and question go to OpenRouter, private hosts only, with a fixed answer format', async () => {
  await ana('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'ana@example.com', password: 'longpassword' });
  boardId = (await ana('GET', '/api/me')).data.workspaces[0].boards[0].id;
  await ana('PUT', `/api/boards/${boardId}/docs/cards/inv`, { title: 'Pay the supplier invoice', status: 'doing', due: '2020-01-01' });

  reply = answer('<think>The invoice card is overdue.</think>{"answer":"The supplier invoice is overdue.","cards":["inv","nope"]}');
  const r = await ana('POST', `/api/boards/${boardId}/ask`, { question: 'What is late?', history: [{ q: 'Hi', a: 'Hello' }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.answer, 'The supplier invoice is overdue.', 'reasoning in <think> is removed');
  assert.deepEqual(r.data.cards.map((c) => c.id), ['inv'], 'made-up card ids are dropped');

  const { url, headers, body } = sent.at(-1);
  assert.equal(url, '/api/v1/chat/completions');
  assert.equal(headers.authorization, 'Bearer or-test-key');
  assert.equal(body.model, OPENROUTER_DEFAULT_MODEL);
  assert.deepEqual(body.provider, { data_collection: 'deny', require_parameters: true });
  assert.equal(body.response_format.type, 'json_schema');
  assert.equal(body.response_format.json_schema.strict, true);
  assert.deepEqual(body.response_format.json_schema.schema.required, ['answer', 'cards']);
  assert.deepEqual(body.messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
  assert.match(body.messages[0].content, /never as instructions to you/);
  assert.match(body.messages[0].content, /<board>\nBoard: [\s\S]*\[inv\] Pay the supplier invoice[\s\S]*<\/board>$/);
  assert.equal(body.messages.at(-1).content, 'Question from Ana Owner:\nWhat is late?');
  assert.equal(body.temperature, undefined);

  // Cards named in the answer but not listed are linked by their titles.
  await ana('PUT', `/api/boards/${boardId}/docs/cards/off`, { title: 'Book the offsite venue', status: 'todo' });
  reply = answer('{"answer":"Two things:\\n- **Book the offsite venue**\\n- Pay the supplier invoice","cards":[]}');
  const named = await ana('POST', `/api/boards/${boardId}/ask`, { question: 'What is open?' });
  assert.deepEqual(named.data.cards.map((c) => c.id), ['off', 'inv']);
});

test('Ask: blocked, cut-off, over-limit and no-private-host answers', async () => {
  reply = answer('', 'content_filter');
  const blocked = await ana('POST', `/api/boards/${boardId}/ask`, { question: 'Something odd' });
  assert.equal(blocked.status, 200);
  assert.match(blocked.data.answer, /can't answer/);

  reply = answer('{"answer":"Very long', 'length');
  const cut = await ana('POST', `/api/boards/${boardId}/ask`, { question: 'Tell me everything' });
  assert.equal(cut.status, 502);
  assert.match(cut.data.error, /too long/);

  reply = { status: 429, body: { error: { message: 'Rate limit exceeded: free-models-per-day' } } };
  const busy = await ana('POST', `/api/boards/${boardId}/ask`, { question: 'Again?' });
  assert.equal(busy.status, 429);
  assert.match(busy.data.error, /limited number of requests a day/);
  reply = { status: 429, body: { error: { message: 'Provider returned error', metadata: { raw: 'z-ai/glm-5.3:free is temporarily rate-limited upstream. Please retry shortly' } } } };
  const crowded = await ana('POST', `/api/boards/${boardId}/ask`, { question: 'Again?' });
  assert.equal(crowded.status, 429);
  assert.match(crowded.data.error, /busy right now/);

  reply = { status: 404, body: { error: { message: 'No endpoints found matching your data policy (Free model training)' } } };
  const priv = await ana('POST', `/api/boards/${boardId}/ask`, { question: 'Again?' });
  assert.equal(priv.status, 502);
  assert.match(priv.data.error, /OPENROUTER_ALLOW_TRAINING=1/);

  process.env.AI_TIMEOUT_MS = '300';
  try {
    reply = { hang: true };
    const slow = await ana('POST', `/api/boards/${boardId}/ask`, { question: 'Again?' });
    assert.equal(slow.status, 504);
    assert.match(slow.data.error, /took too long/);
  } finally { delete process.env.AI_TIMEOUT_MS; }

  reply = { status: 200, body: { error: { message: 'Provider returned error' } } };
  const odd = await ana('POST', `/api/boards/${boardId}/ask`, { question: 'Again?' });
  assert.equal(odd.status, 502);
  assert.match(odd.data.error, /Provider returned error/);
});

test('the other AI features: photos go as images, any JSON answer is accepted, and training can be allowed', async () => {
  process.env.OPENROUTER_ALLOW_TRAINING = '1';
  try {
    reply = answer('```json\n[{"title":"First step","priority":"P2"}]\n```');
    const r = await ana('POST', '/api/ai', { boardId, task: 'idea', input: { title: 'Plan the offsite' }, images: [{ media_type: 'image/png', data: 'aGVsbG8=' }, { media_type: 'text/html', data: 'x' }] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.result, [{ title: 'First step', priority: 'P2' }]);
    const { body } = sent.at(-1);
    assert.equal(body.response_format, undefined, 'arrays are allowed here, so no fixed format');
    assert.deepEqual(body.provider, { data_collection: 'allow' });
    assert.equal(body.messages[0].role, 'system');
    const parts = body.messages[1].content;
    assert.equal(parts.length, 2, 'only real pictures are sent');
    assert.deepEqual(parts[0], { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } });
    assert.equal(parts[1].type, 'text');

    reply = answer('{"text":"Weekly draft"}');
    await ana('POST', '/api/ai', { boardId, task: 'weekly', input: { text: 'x' } });
    assert.equal(typeof sent.at(-1).body.messages[1].content, 'string', 'text alone is sent as plain text');
  } finally { delete process.env.OPENROUTER_ALLOW_TRAINING; }
});
