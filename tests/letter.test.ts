import assert from 'node:assert/strict';
import { test } from 'node:test';
import { letterHtml, type Letter } from '../lib/letter.ts';
import { postLetter, postOffice } from '../lib/post.ts';

const letter: Letter = { text: 'Sevgili Ayşe,\n\nBugün yağmur yağdı.', struck: [], stationery: 'typed', machine: 'pistachio', from: 'Test', date: new Date(0) };
const env = { RESEND_API_KEY: 'test-key', LETTER_FROM: 'post@example.com', NODE_ENV: 'test' };
const input = { to: 'reader@example.com', replyTo: 'writer@example.com', from: 'Writer', text: letter.text, id: 'abc' };

function fakePost(status = 200) {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const send = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
    return new Response('{}', { status });
  }) as unknown as typeof fetch;
  return { calls, send };
}

test('what is typed can never become markup', () => {
  const html = letterHtml({ ...letter, text: '<img src=x onerror=alert(1)>\n<a href="http://x">hi</a>', from: '<b>me</b>' });
  assert.ok(!/<img|<a |<b>/.test(html));
});

test('letters use only what mail clients keep', () => {
  for (const stationery of ['typed', 'airmail', 'telegram'] as const) {
    const html = letterHtml({ ...letter, stationery });
    assert.ok(!/<style|<script|<img|position:|display:flex|box-shadow|var\(/.test(html), stationery);
    assert.ok(html.includes('yağmur'));
  }
});

test('a long letter stays under the size where Gmail cuts it off', () => {
  const html = letterHtml({ ...letter, text: 'kelime ve söz '.repeat(1400) });
  assert.ok(new TextEncoder().encode(html).length < 102_000);
});

test('struck words are struck in the letter', () => {
  assert.match(letterHtml({ ...letter, text: 'one two three', struck: [[4, 7]] }), /line-through[^>]*>two</);
});

test('a deployed daktilo does not send until its owner decides who may', async () => {
  const live = { ...env, NODE_ENV: 'production' };
  assert.equal(postOffice(live).open, false);
  assert.equal(postOffice({ ...live, LETTER_PUBLIC: 'true' }).open, true);
  const { calls, send } = fakePost();
  assert.equal((await postLetter(input, 'a', live, send)).status, 503);
  assert.equal((await postLetter({ ...input, passcode: 'no' }, 'a', { ...live, LETTER_PASSCODE: 'yes' }, send)).status, 401);
  assert.equal(calls.length, 0);
});

test('a letter goes out once, to one reader, with replies to the writer', async () => {
  const { calls, send } = fakePost();
  const result = await postLetter({ ...input, from: 'Evil" <x@y.z>\r\nBcc: all@example.com', html: '<script>' }, 'b', env, send);
  assert.equal(result.status, 200);
  const [{ headers, body }] = calls;
  assert.deepEqual(body.to, ['reader@example.com']);
  assert.equal(body.reply_to, 'writer@example.com');
  assert.equal(headers['Idempotency-Key'], 'daktilo-abc');
  assert.ok(!/[\r\n]/.test(body.from as string));
  assert.equal((body.from as string).match(/</g)?.length, 1);
  assert.ok(!(body.html as string).includes('<script>'));
});

test('bad addresses are refused, and so is a flood', async () => {
  const { calls, send } = fakePost();
  assert.equal((await postLetter({ ...input, to: 'a@b.co, c@d.co' }, 'c', env, send)).status, 400);
  const statuses = [];
  for (let i = 0; i < 9; i++) statuses.push((await postLetter(input, 'd', env, send)).status);
  assert.deepEqual([statuses[7], statuses[8]], [200, 429]);
  assert.equal(calls.length, 8);
});

test('a refused letter is reported as not sent', async () => {
  const { send } = fakePost(422);
  const result = await postLetter(input, 'e', env, send);
  assert.equal(result.body.ok, false);
});
