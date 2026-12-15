// Server log lines. LOG_FORMAT=json writes one JSON object per line, for log collectors (Datadog, Loki,
// CloudWatch, Azure Monitor); otherwise lines are short and readable. LOG_REQUESTS=1 also logs every request.
export function log(level, msg, fields = {}) {
  if (process.env.NODE_ENV === 'test' && level !== 'error') return;
  const out = level === 'error' ? console.error : console.log;
  if (process.env.LOG_FORMAT === 'json') return out(JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields }));
  const extra = Object.entries(fields).filter(([k, v]) => v !== undefined && v !== '' && k !== 'stack').map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' ');
  out(`[${level}] ${msg}${extra ? ' ' + extra : ''}${fields.stack ? '\n' + fields.stack : ''}`);
}
