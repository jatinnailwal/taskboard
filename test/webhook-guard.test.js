// Webhooks must not reach this machine, the local network or the cloud metadata service, however the address is written.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.NODE_ENV = 'test';
process.env.WEBHOOK_ALLOW_HTTP = '';
const { checkHookUrl, postHook, isPrivate } = await import('../server/notify.js');

const got = [];
const receiver = http.createServer((req, res) => {
  got.push(req.url);
  if (req.url === '/moved') { res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }); return res.end(); }
  res.end('ok');
});
await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
const port = receiver.address().port;
after(() => { process.env.WEBHOOK_ALLOW_HTTP = ''; receiver.close(); });

test('inside addresses are refused, including IPv4 written inside IPv6', () => {
  for (const url of [
    'https://169.254.169.254/latest/meta-data/', 'https://[::ffff:169.254.169.254]/x', 'https://[::ffff:a9fe:a9fe]/x',
    'https://[::ffff:127.0.0.1]/x', 'https://[0:0:0:0:0:ffff:10.0.0.1]/x', 'https://[::127.0.0.1]/x', 'https://[::]/x', 'https://[::1]/x',
    'https://[64:ff9b::a9fe:a9fe]/x', 'https://[2002:a9fe:a9fe::1]/x', 'https://[fd00::1]/x', 'https://[fe80::1]/x',
    'https://2852039166/x', 'https://0xa9.0xfe.0xa9.0xfe/x', 'https://0/x', 'https://224.0.0.1/x', 'https://198.18.0.1/x',
    'https://localhost./x', 'https://api.localhost/x',
  ]) assert.notEqual(checkHookUrl(url), '', url);
});

test('public addresses are accepted', () => {
  for (const url of ['https://hooks.slack.com/services/T/B/x', 'https://8.8.8.8/x', 'https://[::ffff:8.8.8.8]/x', 'https://[2606:4700:4700::1111]/x', 'https://172.32.0.1/x']) {
    assert.equal(checkHookUrl(url), '', url);
  }
  assert.equal(isPrivate('100.128.0.1'), false);
});

test('a name is checked as the connection is made, so it cannot point inside', async () => {
  // "localhost" is a name, not numbers: only the check at connect time can stop it.
  await assert.rejects(postHook(`http://localhost:${port}/hook`, { text: 'hi' }), /inside your network/);
  await assert.rejects(postHook(`http://[::ffff:7f00:1]:${port}/hook`, { text: 'hi' }), /inside your network/);
  assert.equal(got.length, 0, 'nothing reached the receiver');
  // The same message goes through when inside addresses are allowed (WEBHOOK_ALLOW_HTTP=1, for testing only).
  process.env.WEBHOOK_ALLOW_HTTP = '1';
  await postHook(`http://localhost:${port}/hook`, { text: 'hi' });
  assert.deepEqual(got, ['/hook']);
  // Redirects are not followed.
  await assert.rejects(postHook(`http://localhost:${port}/moved`, { text: 'hi' }), /answered 302/);
  assert.deepEqual(got, ['/hook', '/moved']);
});
