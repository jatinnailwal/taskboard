// Optional AI features through the Anthropic API.
// On when ANTHROPIC_API_KEY is set. AI_MOCK=1 returns canned answers, for tests and demos.

import { mockAsk } from './ask.js';

// ANTHROPIC_API_URL is for tests, which run a fake API.
const api = () => process.env.ANTHROPIC_API_URL || 'https://api.anthropic.com/v1/messages';

export const aiEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.AI_MOCK === '1');

const SYSTEM = 'You are the assistant inside a team task board. Reply with exactly one JSON value and nothing else: no prose, no code fences.';

export async function askJson({ prompt, images = [] }) {
  if (process.env.AI_MOCK === '1') return mock(prompt);
  if (!process.env.ANTHROPIC_API_KEY) throw Object.assign(new Error('AI is off. Add ANTHROPIC_API_KEY to turn it on.'), { status: 503 });
  const content = [];
  for (const im of images.slice(0, 2)) {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(im.media_type || '') || typeof im.data !== 'string') continue;
    content.push({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } });
  }
  content.push({ type: 'text', text: String(prompt).slice(0, 40000) });
  const res = await fetch(api(), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: process.env.AI_MODEL || 'claude-sonnet-5-5',
      max_tokens: 4000,
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw Object.assign(new Error(`AI request failed (${res.status}). ${detail.slice(0, 200)}`), { status: 502 });
  }
  const body = await res.json();
  const text = (body.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  return parseJson(text);
}

// The Ask panel. The rules and the board text go in the system prompt, the board text marked for caching, so
// follow-up questions within a few minutes read it from the cache instead of paying for it again.
// `history` holds the earlier questions and answers of this conversation, oldest first.
const ASK_SCHEMA = {
  type: 'object',
  properties: { answer: { type: 'string' }, cards: { type: 'array', items: { type: 'string' } } },
  required: ['answer', 'cards'],
  additionalProperties: false,
};
// Models that can hand a declined request to another model by themselves.
const FALLBACK_MODELS = new Set(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-fable-5-2']);

export async function askBoard({ rules, context, history = [], question, asker }) {
  if (process.env.AI_MOCK === '1') return { ...mockAsk(context, question), usage: null };
  if (!process.env.ANTHROPIC_API_KEY) throw Object.assign(new Error('AI is off. Add ANTHROPIC_API_KEY to turn it on.'), { status: 503 });
  const model = process.env.AI_MODEL || 'claude-sonnet-5-5';
  const messages = [];
  for (const t of history) {
    messages.push({ role: 'user', content: t.q });
    messages.push({ role: 'assistant', content: t.a });
  }
  messages.push({ role: 'user', content: `Question from ${asker}:\n${question}` });
  const headers = { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' };
  const body = {
    model,
    max_tokens: 16000,
    system: [
      { type: 'text', text: rules },
      { type: 'text', text: `<board>\n${context}\n</board>`, cache_control: { type: 'ephemeral' } },
    ],
    messages,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: ASK_SCHEMA } },
  };
  if (FALLBACK_MODELS.has(model)) {
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    body.fallbacks = 'default';
  }
  const res = await fetch(api(), { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw Object.assign(new Error(`AI request failed (${res.status}). ${detail.slice(0, 200)}`), { status: 502 });
  }
  const out = await res.json();
  if (out.stop_reason === 'refusal') return { answer: 'Sorry, I can\'t answer that one.', cards: [], usage: out.usage };
  if (out.stop_reason === 'max_tokens') throw Object.assign(new Error('The answer was too long. Try a narrower question.'), { status: 502 });
  const text = (out.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const parsed = parseJson(text);
  return { answer: String(parsed.answer || ''), cards: Array.isArray(parsed.cards) ? parsed.cards.map(String) : [], usage: out.usage };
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
