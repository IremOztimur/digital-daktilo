import type { MachineId } from './sound.ts';
import { sheetTitle, type Struck } from './sheets.ts';

/*
 * A typed page as an email. The rules come from the clients, not from taste:
 * Gmail drops web fonts, positioning, shadows and (when pasted) every <style> block;
 * Outlook on Windows only lays out tables. So: tables, inline styles, solid fallbacks,
 * no images to be blocked, and everything under the ~102 KB where Gmail cuts a message off.
 */

export const STATIONERY = {
  typed: 'Typed page',
  airmail: 'Airmail',
  telegram: 'Telegram',
} as const;
export type Stationery = keyof typeof STATIONERY;

export interface Letter {
  text: string;
  struck: Struck[];
  stationery: Stationery;
  machine: MachineId;
  from: string;
  /** Shown in the footer and used for replies. */
  replyTo?: string;
  date: Date;
}

export const MAX_TEXT = 20_000;
const GMAIL_CLIP = 95_000;

const TYPE = "'Courier Prime','Courier New',Courier,monospace";
const SANS = "Futura,'Century Gothic','Trebuchet MS',Arial,sans-serif";
const PAPER = { typed: '#f7f3e6', airmail: '#fbfaf5', telegram: '#ecdcae' };
const BODY: Record<MachineId, { paint: string; key: string; legend: string }> = {
  pistachio: { paint: '#8fb09a', key: '#22392f', legend: '#f3f3e4' },
  brick: { paint: '#a8301f', key: '#1d1917', legend: '#f7efe2' },
  midnight: { paint: '#2b3b5c', key: '#e9e3d1', legend: '#28324a' },
};
/** A ribbon never inks evenly. Solid colours, because opacity is not safe everywhere. */
const INKS = ['#26272b', '#3a3b40', '#1c1d21', '#4a4a4e'];

export function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function typeset({ text, struck }: Pick<Letter, 'text' | 'struck'>, uneven: boolean): string {
  const out = new Uint8Array(text.length);
  for (const [from, to] of struck) out.fill(1, Math.max(0, from), Math.min(text.length, to));
  let html = '';
  let at = 0;
  // Words, not letters: enough to look typed, a tenth of the weight.
  for (const word of text.split(/(\s+)/)) {
    let run = '';
    let gone = out[at];
    const flush = () => {
      if (!run) return;
      const body = escapeHtml(run).replace(/\n/g, '<br>').replace(/ {2}/g, '&nbsp; ');
      const ink = INKS[(at * 7 + run.length * 3) % INKS.length];
      const style = [gone && 'text-decoration:line-through', uneven && run.trim() && ink !== INKS[0] && `color:${ink}`].filter(Boolean);
      html += style.length ? `<span style="${style.join(';')}">${body}</span>` : body;
      run = '';
    };
    for (const char of word.split('')) {
      if (out[at] !== gone) {
        flush();
        gone = out[at];
      }
      run += char;
      at++;
    }
    flush();
  }
  return html;
}

const cell = (style: string, inner: string, attrs = '') => `<td ${attrs} style="${style}">${inner}</td>`;
const table = (style: string, rows: string, attrs = '') =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" ${attrs} style="border-collapse:separate;${style}">${rows}</table>`;

function heading({ stationery, date }: Letter) {
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' });
  const plain = `font-family:${TYPE};font-size:15px;line-height:22px;color:#55524a`;
  if (stationery === 'airmail') {
    const stamp = table('', `<tr>${cell(`width:66px;height:78px;border:2px dashed #b9b2a0;background-color:#1f5f8b;color:#ffffff;font-family:${SANS};font-size:13px;line-height:17px;text-align:center`, 'UÇAK<br>İLE', 'width="66" height="78" align="center" valign="middle" bgcolor="#1f5f8b"')}</tr>`, 'align="right"');
    return `<tr>${cell('padding:28px 36px 0 36px', table('width:100%', `<tr>${cell(plain, `<strong style="color:#1f4e79">PAR AVION</strong><br>${day}`, 'valign="top"')}${cell('', stamp, 'align="right" valign="top"')}</tr>`, 'width="100%"'))}</tr>`;
  }
  if (stationery === 'telegram') {
    return `<tr>${cell(`padding:22px 36px 14px 36px;border-bottom:3px double #3b3423;font-family:${SANS};font-size:30px;line-height:36px;letter-spacing:6px;color:#3b3423`, `TELGRAF<br><span style="${plain};letter-spacing:0">${day}</span>`)}</tr>`;
  }
  return `<tr>${cell(`padding:36px 36px 0 36px;text-align:right;${plain}`, day, 'align="right"')}</tr>`;
}

/** The machine the page came out of: seven round keys on a painted case. */
function machineStrip(machine: MachineId) {
  const { paint, key, legend } = BODY[machine];
  const keys = [...'DAKTİLO']
    .map((c) => cell('padding:0 4px', table('', `<tr>${cell(`width:34px;height:34px;border-radius:17px;border:2px solid #d9dcd8;background-color:${key};color:${legend};font-family:${SANS};font-size:15px;line-height:34px;text-align:center`, c, `width="34" height="34" align="center" bgcolor="${key}"`)}</tr>`)))
    .join('');
  return (
    `<tr>${cell('background-color:#1b1c1e;font-size:0;line-height:0;height:14px', '&nbsp;', 'height="14" bgcolor="#1b1c1e"')}</tr>` +
    `<tr>${cell(`padding:20px 10px 22px 10px;background-color:${paint};border-radius:0 0 26px 26px`, table('margin:0 auto', `<tr>${keys}</tr>`, 'align="center"'), `align="center" bgcolor="${paint}"`)}</tr>`
  );
}

export function letterSubject(text: string) {
  return sheetTitle(text).replace(/[,.;:\s]+$/, '');
}

export function letterText({ text, struck, from, replyTo }: Letter): string {
  let out = '';
  let at = 0;
  for (const [a, b] of struck) {
    out += text.slice(at, a);
    at = b;
  }
  return `${out + text.slice(at)}\n\n--\nTyped by ${from}${replyTo ? ` (${replyTo})` : ''} on Digital Daktilo`;
}

/** `fragment` leaves out the document around it, for pasting into a mail window. */
export function letterHtml(letter: Letter, fragment = false): string {
  const build = (uneven: boolean) => {
    const { stationery, machine, from, replyTo } = letter;
    const paper = PAPER[stationery];
    const words = typeset(letter, uneven);
    const page = table(
      `width:100%;background-color:${paper}`,
      heading(letter) +
        `<tr>${cell(`padding:26px 36px 44px 36px;font-family:${TYPE};font-size:17px;line-height:29px;color:${INKS[0]};text-align:left;word-break:break-word`, words, 'align="left"')}</tr>`,
      `width="100%" bgcolor="${paper}"`,
    );
    const stripes = 'repeating-linear-gradient(135deg,#b3392f 0,#b3392f 14px,#fbfaf5 14px,#fbfaf5 28px,#1f4e79 28px,#1f4e79 42px,#fbfaf5 42px,#fbfaf5 56px)';
    const sheet = stationery === 'airmail'
      ? cell(`padding:10px;background-color:#b3392f;background-image:${stripes}`, page, 'bgcolor="#b3392f"')
      : cell(`background-color:${paper}`, page, `bgcolor="${paper}"`);
    const sender = replyTo ? `${escapeHtml(from)} (${escapeHtml(replyTo)})` : escapeHtml(from);
    const inner = table(
      'width:100%;max-width:600px;margin:0 auto',
      `<tr>${sheet}</tr>${machineStrip(machine)}` +
        `<tr>${cell(`padding:18px 12px 0 12px;font-family:${SANS};font-size:14px;line-height:21px;color:#e9dfcf;text-align:center`, `Typed by ${sender} on Digital Daktilo.`, 'align="center"')}</tr>`,
      'width="600" align="center"',
    );
    const desk = table('width:100%;background-color:#5a4030', `<tr>${cell('padding:32px 12px 36px 12px', inner, 'align="center"')}</tr>`, 'width="100%" bgcolor="#5a4030"');
    if (fragment) return desk;
    return (
      `<!DOCTYPE html><html lang="und"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">` +
      `<title>${escapeHtml(letterSubject(letter.text))}</title></head><body style="margin:0;padding:0;background-color:#5a4030">${desk}</body></html>`
    );
  };
  const typed = build(true);
  return new TextEncoder().encode(typed).length < GMAIL_CLIP ? typed : build(false);
}
