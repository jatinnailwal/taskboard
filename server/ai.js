// Optional AI features through the Anthropic API.
// On when ANTHROPIC_API_KEY is set. AI_MOCK=1 returns canned answers, for tests and demos.

const API = 'https://api.anthropic.com/v1/messages';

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
  const res = await fetch(API, {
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
