// Optional AI features, through OpenRouter (open-source models) or the Anthropic API.
// On when OPENROUTER_API_KEY or ANTHROPIC_API_KEY is set; AI_PROVIDER picks one when both are.
// AI_MOCK=1 returns canned answers, for tests and demos.

import { mockAsk } from './ask.js';

// The *_API_URL settings are for tests, which run a fake API.
const anthropicUrl = () => process.env.ANTHROPIC_API_URL || 'https://api.anthropic.com/v1/messages';
const openRouterUrl = () => process.env.OPENROUTER_API_URL || 'https://openrouter.ai/api/v1/chat/completions';
// A free, open-source model: no cost, but OpenRouter limits how many requests a day free models get.
export const OPENROUTER_DEFAULT_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5-5';

export function aiProvider() {
  const want = process.env.AI_PROVIDER;
  const or = Boolean(process.env.OPENROUTER_API_KEY), an = Boolean(process.env.ANTHROPIC_API_KEY);
  if (want === 'openrouter') return or ? 'openrouter' : '';
  if (want === 'anthropic') return an ? 'anthropic' : '';
  return or ? 'openrouter' : an ? 'anthropic' : '';
}
// OpenRouter model names look like "maker/model"; a bare Claude name from an older .env is ignored there.
export function aiModel() {
  const set = process.env.AI_MODEL || '';
  return aiProvider() === 'openrouter' ? (set.includes('/') ? set : OPENROUTER_DEFAULT_MODEL) : set || ANTHROPIC_DEFAULT_MODEL;
}
export const aiEnabled = () => Boolean(aiProvider() || process.env.AI_MOCK === '1');
export const aiLabel = () => (process.env.AI_MOCK === '1' ? 'test answers' : aiProvider() ? `${aiProvider()} ${aiModel()}` : 'off');
const off = () => Object.assign(new Error('AI is off. Add OPENROUTER_API_KEY or ANTHROPIC_API_KEY to turn it on.'), { status: 503 });
const failed = async (res) => Object.assign(new Error(`AI request failed (${res.status}). ${(await res.text().catch(() => '')).slice(0, 200)}`), { status: 502 });

// A request to the AI service. A model that takes too long gets a plain message instead of a server error.
// AI_TIMEOUT_MS is for tests.
const wait = (ms) => AbortSignal.timeout(Number(process.env.AI_TIMEOUT_MS) || ms);
async function send(url, init) {
  try {
    return await fetch(url, init);
  } catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') throw Object.assign(new Error('The AI took too long to answer. Try again, or ask a shorter question.'), { status: 504 });
    throw Object.assign(new Error('Couldn\'t reach the AI service. Try again in a moment.'), { status: 502 });
  }
}

const SYSTEM = 'You are the assistant inside a team task board. Reply with exactly one JSON value and nothing else: no prose, no code fences.';
const IMAGE = /^image\/(png|jpeg|webp|gif)$/;

// One OpenRouter request. Unless OPENROUTER_ALLOW_TRAINING=1, only hosts that don't keep or train on what they're sent
// are used (data_collection: deny). Hosts of free models often do keep it, so a free model may need that setting.
const allowTraining = () => process.env.OPENROUTER_ALLOW_TRAINING === '1';
async function openRouter(body, { strict = false } = {}) {
  const res = await send(openRouterUrl(), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'x-title': process.env.APP_NAME || 'Taskboard' },
    body: JSON.stringify({ model: aiModel(), ...body, provider: { data_collection: allowTraining() ? 'allow' : 'deny', ...(strict ? { require_parameters: true } : {}) } }),
    signal: wait(120_000),
  });
  if (res.status === 429) {
    // Either the model's host is busy (common with free models, it passes in minutes) or this key's daily allowance is used up.
    const detail = await res.text().catch(() => '');
    throw Object.assign(new Error(/upstream|overloaded|temporarily/i.test(detail)
      ? 'The AI model is busy right now. Try again in a minute.'
      : 'The AI has reached its limit for now. Free models get a limited number of requests a day; try again later.'), { status: 429 });
  }
  if (res.status === 404 && !allowTraining()) {
    const detail = await res.text().catch(() => '');
    if (/data policy|privacy|training|data_collection/i.test(detail)) {
      throw Object.assign(new Error('No host of this AI model promises not to keep what it is sent. Choose another model in AI_MODEL, or set OPENROUTER_ALLOW_TRAINING=1 to allow hosts that may keep and learn from board text.'), { status: 502 });
    }
    throw Object.assign(new Error(`AI request failed (404). ${detail.slice(0, 200)}`), { status: 502 });
  }
  if (!res.ok) throw await failed(res);
  const out = await res.json();
  if (out.error) throw Object.assign(new Error(`AI request failed. ${String(out.error.message || '').slice(0, 200)}`), { status: 502 });
  const choice = (out.choices || [])[0];
  if (!choice) throw Object.assign(new Error('The AI gave no answer. Try again.'), { status: 502 });
  // Some open models write their reasoning inside <think> … </think> before the answer.
  const text = String(choice.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const u = out.usage || {};
  return { text, finish: choice.finish_reason, usage: { input_tokens: u.prompt_tokens, output_tokens: u.completion_tokens, cache_read_input_tokens: u.prompt_tokens_details?.cached_tokens } };
}

export async function askJson({ prompt, images = [] }) {
  if (process.env.AI_MOCK === '1') return mock(prompt);
  const provider = aiProvider();
  if (!provider) throw off();
  const pics = images.slice(0, 2).filter((im) => IMAGE.test(im.media_type || '') && typeof im.data === 'string');
  const text = String(prompt).slice(0, 40000);
  if (provider === 'openrouter') {
    const content = [...pics.map((im) => ({ type: 'image_url', image_url: { url: `data:${im.media_type};base64,${im.data}` } })), { type: 'text', text }];
    const out = await openRouter({ max_tokens: 8000, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: pics.length ? content : text }] });
    return parseJson(out.text);
  }
  const content = [...pics.map((im) => ({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } })), { type: 'text', text }];
  const res = await send(anthropicUrl(), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: aiModel(), max_tokens: 4000, system: SYSTEM, messages: [{ role: 'user', content }] }),
    signal: wait(90_000),
  });
  if (!res.ok) throw await failed(res);
  const body = await res.json();
  return parseJson((body.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''));
}

// The Ask panel. The rules and the board text come first and stay the same between questions, so follow-up questions
// can be read from the cache: marked for caching with Anthropic, cached by the provider where OpenRouter's providers do it.
// `history` holds the earlier questions and answers of this conversation, oldest first.
const ASK_SCHEMA = {
  type: 'object',
  properties: { answer: { type: 'string' }, cards: { type: 'array', items: { type: 'string' } } },
  required: ['answer', 'cards'],
  additionalProperties: false,
};
// Claude models that can hand a declined request to another model by themselves.
const FALLBACK_MODELS = new Set(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-fable-5-2']);
const CANT = 'Sorry, I can\'t answer that one.';
const TOO_LONG = () => Object.assign(new Error('The answer was too long. Try a narrower question.'), { status: 502 });
const answerOf = (text, usage) => {
  const parsed = parseJson(text);
  return { answer: String(parsed.answer || ''), cards: Array.isArray(parsed.cards) ? parsed.cards.map(String) : [], usage };
};

export async function askBoard({ rules, context, history = [], question, asker }) {
  if (process.env.AI_MOCK === '1') return { ...mockAsk(context, question), usage: null };
  const provider = aiProvider();
  if (!provider) throw off();
  const turns = [];
  for (const t of history) turns.push({ role: 'user', content: t.q }, { role: 'assistant', content: t.a });
  turns.push({ role: 'user', content: `Question from ${asker}:\n${question}` });
  const board = `<board>\n${context}\n</board>`;

  if (provider === 'openrouter') {
    const out = await openRouter({
      max_tokens: 8000,
      messages: [{ role: 'system', content: `${rules}\n\n${board}` }, ...turns],
      response_format: { type: 'json_schema', json_schema: { name: 'board_answer', strict: true, schema: ASK_SCHEMA } },
    }, { strict: true });
    if (out.finish === 'content_filter') return { answer: CANT, cards: [], usage: out.usage };
    if (out.finish === 'length') throw TOO_LONG();
    return answerOf(out.text, out.usage);
  }

  const model = aiModel();
  const headers = { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' };
  const body = {
    model,
    max_tokens: 16000,
    system: [{ type: 'text', text: rules }, { type: 'text', text: board, cache_control: { type: 'ephemeral' } }],
    messages: turns,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: ASK_SCHEMA } },
  };
  if (FALLBACK_MODELS.has(model)) {
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    body.fallbacks = 'default';
  }
  const res = await send(anthropicUrl(), { method: 'POST', headers, body: JSON.stringify(body), signal: wait(120_000) });
  if (!res.ok) throw await failed(res);
  const out = await res.json();
  if (out.stop_reason === 'refusal') return { answer: CANT, cards: [], usage: out.usage };
  if (out.stop_reason === 'max_tokens') throw TOO_LONG();
  return answerOf((out.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''), out.usage);
}

export function parseJson(text) {
  const t = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(t);
  } catch {
    const m = t.match(/[[{][\s\S]*[\]}]/);
    if (m) return JSON.parse(m[0]);
    throw Object.assign(new Error('The AI reply was not valid JSON.'), { status: 502 });
  }
}

// Deterministic answers for tests. Each prompt carries a "TASK:" line naming what it wants.
function mock(prompt) {
  const task = (String(prompt).match(/^TASK: (\w+)/m) || [])[1];
  if (task === 'braindump') {
    const src = (String(prompt).split('TEXT START')[1] || '').split('TEXT END')[0];
    const lines = src.split('\n').map((s) => s.replace(/^[-*\d.\s]+/, '').trim()).filter(Boolean);
    return {
      cards: lines.slice(0, 20).map((l, i) => ({
        title: l.slice(0, 90),
        priority: i === 0 ? 'P1' : '',
        due: '',
        area: '',
        next: '',
        waiting: /waiting|wait for|chase/i.test(l) ? 'Someone' : '',
      })),
    };
  }
  if (task === 'weekly') return { text: 'Mock weekly update. Add an API key for a real draft.' };
  if (task === 'parse') {
    const src = (String(prompt).split('TEXT START')[1] || '').split('TEXT END')[0].trim();
    return { title: src.slice(0, 90), priority: '', due: '', area: '', waiting: '' };
  }
  // The Ideas tab asks for an array of tasks.
  return [
    { title: 'First step from the idea', area: '', priority: 'P2', next: 'Write the first draft', why: 'Mock suggestion.' },
    { title: 'Second step from the idea', area: '', priority: 'P3', next: '', why: 'Mock suggestion.' },
  ];
}
