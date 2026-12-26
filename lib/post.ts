import { letterHtml, letterSubject, letterText, MAX_TEXT, STATIONERY, type Letter } from './letter.ts';

/** Server side of sending a letter. Kept apart from the route so it can be tested without a network. */

type Env = Record<string, string | undefined>;
type Result = { status: number; body: { ok: boolean; error?: string } };

const ADDRESS = /^[^\s@<>"(),:;\\[\]]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const MACHINES = ['pistachio', 'brick', 'midnight'];
const HOUR = 3_600_000;
const PER_HOUR = 8;

/**
 * Anyone who can reach this can send mail in your name, so a deployed copy stays shut
 * until its owner chooses: a passcode, or LETTER_PUBLIC=true.
 */
export function postOffice(env: Env) {
  const configured = Boolean(env.RESEND_API_KEY && env.LETTER_FROM);
  const guarded = Boolean(env.LETTER_PASSCODE);
  const allowed = guarded || env.LETTER_PUBLIC === 'true' || env.NODE_ENV !== 'production';
  return { open: configured && allowed, passcode: guarded };
}

const refuse = (status: number, error: string): Result => ({ status, body: { ok: false, error } });
const line = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(/[\p{Cc}<>"\\]+/gu, ' ').trim().slice(0, max) : '';

function readRanges(value: unknown, length: number): [number, number][] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 2000)
    .filter((r) => Array.isArray(r) && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= 0 && r[0] < r[1] && r[1] <= length)
    .map((r): [number, number] => [r[0], r[1]]);
}

const sent = new Map<string, number[]>();
function tooMany(who: string, now: number) {
  const recent = (sent.get(who) ?? []).filter((t) => now - t < HOUR);
  if (recent.length >= PER_HOUR) return true;
  recent.push(now);
  sent.set(who, recent);
  if (sent.size > 5000) sent.delete(sent.keys().next().value!);
  return false;
}

export async function postLetter(input: unknown, who: string, env: Env, send: typeof fetch = fetch, now = Date.now()): Promise<Result> {
  const office = postOffice(env);
  if (!office.open) return refuse(503, 'Sending is not set up on this daktilo.');
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;

  if (office.passcode && raw.passcode !== env.LETTER_PASSCODE) {
    if (tooMany(`guess:${who}`, now)) return refuse(429, 'Too many tries. Wait an hour.');
    return refuse(401, 'That passcode is not right.');
  }
  const to = line(raw.to, 254);
  const replyTo = line(raw.replyTo, 254);
  const from = line(raw.from, 60);
  const text = typeof raw.text === 'string' ? raw.text : '';
  if (!ADDRESS.test(to)) return refuse(400, 'Check the address you are sending to.');
  if (!ADDRESS.test(replyTo)) return refuse(400, 'Check your own address, so they can write back.');
  if (!from) return refuse(400, 'Add your name.');
  if (!text.trim()) return refuse(400, 'The page is empty.');
  if (text.length > MAX_TEXT) return refuse(400, `The page is too long to email. Keep it under ${MAX_TEXT.toLocaleString('en')} characters.`);
  if (tooMany(who, now)) return refuse(429, `Only ${PER_HOUR} letters an hour. Try again later.`);

  // The markup is always built here from plain text; HTML from the browser is never accepted.
  const letter: Letter = {
    text,
    struck: readRanges(raw.struck, text.length),
    stationery: typeof raw.stationery === 'string' && Object.hasOwn(STATIONERY, raw.stationery) ? (raw.stationery as Letter['stationery']) : 'typed',
    machine: MACHINES.includes(raw.machine as string) ? (raw.machine as Letter['machine']) : 'pistachio',
    from,
    replyTo,
    date: new Date(now),
  };
  const key = line(raw.id, 80);
  try {
    const response = await send('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        // Pressing Send twice still posts one letter.
        ...(key ? { 'Idempotency-Key': `daktilo-${key}` } : {}),
      },
      body: JSON.stringify({
        from: `"${from} via Daktilo" <${env.LETTER_FROM}>`,
        to: [to],
        reply_to: replyTo,
        subject: line(raw.subject, 150) || letterSubject(text),
        html: letterHtml(letter),
        text: letterText(letter),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) return { status: 200, body: { ok: true } };
    console.error('Resend refused a letter:', response.status, (await response.text()).slice(0, 300));
    if (response.status === 403) return refuse(502, 'The mail service only delivers to its owner until a domain is verified.');
    return refuse(502, 'The mail service refused the letter. It was not sent.');
  } catch (error) {
    console.error('Could not reach Resend:', error);
    return refuse(502, 'The mail service did not answer. Press Send again; it will not go twice.');
  }
}
