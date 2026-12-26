import { useMemo, useRef, useState } from 'react';
import { letterHtml, letterSubject, letterText, MAX_TEXT, STATIONERY, type Letter, type Stationery } from '@/lib/letter';
import type { Sheet } from '@/lib/sheets';
import type { MachineId } from '@/lib/sound';

interface Props {
  machine: MachineId;
  page(): Sheet;
  onSent(): void;
  onClosed(): void;
}

const SENDER = 'daktilo.sender';

function storedSender(): { from: string; replyTo: string } {
  try {
    return { from: '', replyTo: '', ...JSON.parse(localStorage.getItem(SENDER) ?? '{}') };
  } catch {
    return { from: '', replyTo: '' };
  }
}

export function LetterPanel({ machine, page, onSent, onClosed }: Props) {
  const panel = useRef<HTMLElement>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [opened, setOpened] = useState(() => new Date());
  const [office, setOffice] = useState<{ open: boolean; passcode: boolean } | null>(null);
  const [stationery, setStationery] = useState<Stationery>('typed');
  const [sender, setSender] = useState(storedSender);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [passcode, setPasscode] = useState('');
  const [status, setStatus] = useState<{ text: string; bad?: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  const attempt = useRef({ key: '', content: '' });

  const letter = useMemo<Letter | null>(
    () =>
      sheet && {
        text: sheet.text,
        struck: sheet.struck,
        stationery,
        machine,
        from: sender.from.trim() || 'someone',
        replyTo: sender.replyTo.trim() || undefined,
        date: opened,
      },
    [sheet, stationery, machine, sender, opened],
  );
  const html = useMemo(() => (letter ? letterHtml(letter) : ''), [letter]);
  const empty = !sheet?.text.trim();
  const long = (sheet?.text.length ?? 0) > MAX_TEXT;

  const open = () => {
    const current = page();
    setSheet(current);
    setOpened(new Date());
    setSubject(current.text.trim() ? letterSubject(current.text) : '');
    setStatus(null);
    fetch('/api/letter')
      .then((r) => r.json())
      .then(setOffice)
      .catch(() => setOffice({ open: false, passcode: false }));
  };

  const copy = async () => {
    if (!letter) return;
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([letterHtml(letter, true)], { type: 'text/html' }),
          'text/plain': new Blob([letterText(letter)], { type: 'text/plain' }),
        }),
      ]);
      setStatus({ text: 'Copied. Paste it into a new message in Gmail, Outlook or Apple Mail.' });
    } catch {
      setStatus({ text: 'The browser blocked copying. Allow clipboard access and try again.', bad: true });
    }
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sheet || sending) return;
    const content = { to, subject, ...sender, text: sheet.text, struck: sheet.struck, stationery, machine };
    // The same letter keeps its key, so trying again after a lost connection can't post it twice.
    const print = JSON.stringify(content);
    if (attempt.current.content !== print) attempt.current = { key: crypto.randomUUID(), content: print };
    setSending(true);
    setStatus({ text: 'Sending…' });
    try {
      const response = await fetch('/api/letter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...content, passcode, id: attempt.current.key }),
      });
      const result = await response.json();
      if (!result.ok) throw new Error(result.error);
      attempt.current = { key: '', content: '' };
      try {
        localStorage.setItem(SENDER, JSON.stringify(sender));
      } catch {}
      setStatus({ text: `Sent to ${to}.` });
      setTo('');
      onSent();
    } catch (error) {
      const known = error instanceof Error && !(error instanceof TypeError) && !(error instanceof SyntaxError) && error.message;
      setStatus({ text: known || 'The letter did not go. Check your connection and press Send again.', bad: true });
    } finally {
      setSending(false);
    }
  };

  return (
    <aside
      id="letter"
      popover="auto"
      ref={panel}
      className="panel panel-letter"
      aria-label="Send as a letter"
      onToggle={(e) => (e.newState === 'open' ? open() : onClosed())}
    >
      <form onSubmit={send}>
        <h2>Send as a letter</h2>
        <fieldset>
          <legend>Paper</legend>
          <div className="papers">
            {(Object.keys(STATIONERY) as Stationery[]).map((id) => (
              <label key={id} className="paper-choice">
                <input type="radio" name="stationery" checked={stationery === id} onChange={() => setStationery(id)} />
                <span className="paper-swatch" data-paper={id} />
                {STATIONERY[id]}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="field">
          Your name
          <input required maxLength={60} autoComplete="name" value={sender.from} onChange={(e) => setSender({ ...sender, from: e.target.value })} />
        </label>
        {office?.open && (
          <>
            <label className="field">
              Your email, for replies
              <input required type="email" autoComplete="email" value={sender.replyTo} onChange={(e) => setSender({ ...sender, replyTo: e.target.value })} />
            </label>
            <label className="field">
              To
              <input required type="email" autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
            <label className="field">
              Subject
              <input maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} />
            </label>
            {office.passcode && (
              <label className="field">
                Passcode
                <input required type="password" autoComplete="off" value={passcode} onChange={(e) => setPasscode(e.target.value)} />
              </label>
            )}
          </>
        )}
        {empty && <p>The page in the machine is empty. Type something first.</p>}
        {long && <p>This page is too long to email. Keep it under {MAX_TEXT.toLocaleString('en')} characters.</p>}
        <div className="letter-actions">
          {office?.open && (
            <button className="primary" type="submit" disabled={empty || long || sending}>
              Send
            </button>
          )}
          <button className={office?.open ? 'secondary' : 'primary'} type="button" disabled={empty || long} onClick={copy}>
            Copy for your mail app
          </button>
        </div>
        {office && !office.open && (
          <p className="credit">Copy the letter and paste it into a new message. To send from here instead, set up a mail key as described in the README.</p>
        )}
        <p role="status" className={status?.bad ? 'letter-status bad' : 'letter-status'}>
          {status?.text}
        </p>
      </form>
      <iframe title="How the letter will look" sandbox="" srcDoc={html} />
    </aside>
  );
}
