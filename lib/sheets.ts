import { isPaper, type PaperId } from './papers.ts';

/** From, to, and the letters printed on top. Pages kept by older versions have no letters: those were x. */
export type Struck = [from: number, to: number, over?: string];

export interface Sheet {
  id: string;
  text: string;
  /** Letters that were typed over. */
  struck: Struck[];
  paper?: PaperId;
  /** Put in the drawer on purpose. Such a page is never thrown away by starting a new one. */
  kept?: true;
  updated: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

const SHEET = 'daktilo.sheet.';
const CURRENT = 'daktilo.current';

export function blankSheet(): Sheet {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return { id, text: '', struck: [], updated: Date.now() };
}

export function readSheet(store: Store, id: string): Sheet | null {
  try {
    const raw = JSON.parse(store.getItem(SHEET + id) ?? 'null');
    if (!raw || typeof raw.text !== 'string') return null;
    return {
      id,
      text: raw.text,
      struck: Array.isArray(raw.struck) ? raw.struck : [],
      ...(isPaper(raw.paper) && { paper: raw.paper }),
      ...(raw.kept === true && { kept: true as const }),
      updated: Number(raw.updated) || 0,
    };
  } catch {
    return null;
  }
}

/** Every sheet has its own key, so two open tabs can't overwrite each other's drawer. */
export function listSheets(store: Store): Sheet[] {
  const sheets: Sheet[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (!key?.startsWith(SHEET)) continue;
    const sheet = readSheet(store, key.slice(SHEET.length));
    if (sheet) sheets.push(sheet);
  }
  return sheets.sort((a, b) => b.updated - a.updated);
}

/** Returns false when the browser refuses to store it. */
export function saveSheet(store: Store, sheet: Sheet): boolean {
  try {
    if (sheet.text.trim() === '') store.removeItem(SHEET + sheet.id);
    else {
      const { text, struck, paper, kept, updated } = sheet;
      store.setItem(SHEET + sheet.id, JSON.stringify({ text, struck, paper, kept, updated }));
    }
    store.setItem(CURRENT, sheet.id);
    return true;
  } catch {
    return false;
  }
}

export function removeSheet(store: Store, id: string) {
  store.removeItem(SHEET + id);
}

export function lastSheet(store: Store): Sheet {
  try {
    const id = store.getItem(CURRENT);
    return (id && readSheet(store, id)) || blankSheet();
  } catch {
    return blankSheet();
  }
}

export function sheetTitle(text: string): string {
  const line = text.split('\n').find((l) => l.trim() !== '') ?? '';
  return line.replace(/^#+\s*/, '').trim().slice(0, 60) || 'Untitled sheet';
}

/** Struck-out words leave the machine as Markdown strikethrough. */
export function toMarkdown({ text, struck }: Pick<Sheet, 'text' | 'struck'>): string {
  let out = '';
  let at = 0;
  for (const [from, to] of struck) {
    const inner = text.slice(from, to);
    const body = inner.trim();
    out += text.slice(at, from);
    if (body) {
      const lead = inner.indexOf(body);
      out += `${inner.slice(0, lead)}~~${body}~~${inner.slice(lead + body.length)}`;
    } else out += inner;
    at = to;
  }
  return out + text.slice(at);
}

export function fileName(text: string): string {
  const name = sheetTitle(text)
    .replace(/[\\/:*?"<>|.]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-');
  return `${name || 'sheet'}.md`;
}
