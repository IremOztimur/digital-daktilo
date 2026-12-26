import { Annotation, EditorState, type Extension, type TransactionSpec } from '@codemirror/state';
import { strikeOver } from './ink.ts';

/*
 * Ink stays where it lands. There is no erasing, no undo and no squeezing a word in between
 * two others: a key either prints on bare paper or prints on top of what is already there.
 */

/** The key behind a change. Nothing else is allowed to touch the page. */
export const keystroke = Annotation.define<string>();
/** Text brought in from elsewhere, always added after everything written so far. */
export const fed = Annotation.define<boolean>();

/** What one key does with the caret where it is. */
export function strikeKey(state: EditorState, char: string): TransactionSpec {
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  const step = { annotations: keystroke.of(char), userEvent: 'input.type' };
  if (pos === line.to || [...char].length > 1) {
    return { ...step, changes: { from: line.to, insert: char }, selection: { anchor: line.to + char.length } };
  }
  const under = String.fromCodePoint(state.sliceDoc(pos, pos + 2).codePointAt(0)!);
  const to = pos + under.length;
  // The space bar only moves the carriage, and a letter on itself is just a darker letter.
  if (char === ' ' || char === under) return { ...step, selection: { anchor: to } };
  if (under === ' ') return { ...step, changes: { from: pos, to, insert: char }, selection: { anchor: pos + char.length } };
  return { ...step, effects: strikeOver.of({ from: pos, to, over: char }), selection: { anchor: to } };
}

/** `rowEnd` is the end of the row on the sheet, which may fall inside a longer paragraph. */
export function returnKey(state: EditorState, rowEnd: number): TransactionSpec {
  const line = state.doc.lineAt(state.selection.main.head);
  const step = { annotations: keystroke.of('\n'), userEvent: 'input.type' };
  if (rowEnd < line.to) return { ...step, selection: { anchor: rowEnd } };
  if (line.number < state.doc.lines) return { ...step, selection: { anchor: line.to + 1 } };
  return { ...step, changes: { from: line.to, insert: '\n' }, selection: { anchor: line.to + 1 } };
}

/** Backspace moves the carriage back one space, and stops where the row starts. */
export function backKey(state: EditorState, rowStart: number): TransactionSpec | null {
  const pos = state.selection.main.head;
  if (pos <= rowStart) return null;
  const pair = /[\udc00-\udfff]/.test(state.sliceDoc(pos - 1, pos));
  return { selection: { anchor: pos - (pair ? 2 : 1) }, userEvent: 'select.back' };
}

export function feedText(state: EditorState, text: string): TransactionSpec {
  const insert = state.toText(text);
  const end = state.doc.length;
  return { changes: { from: end, insert }, selection: { anchor: end + insert.length }, annotations: fed.of(true), userEvent: 'input.paste' };
}

/** Accents typed with a dead key arrive as a letter that is replaced a moment later. */
export function sameLetter(before: string, after: string) {
  const plain = (s: string) => s.normalize('NFD')[0]?.toLocaleLowerCase('tr');
  return [...before].length === 1 && [...after].length === 1 && plain(before) === plain(after);
}

/** Whatever a shortcut, a menu or the browser tries, written text is not removed. */
export function permanentInk(): Extension {
  return EditorState.changeFilter.of(
    (tr) => tr.annotation(keystroke) !== undefined || tr.annotation(fed) === true || tr.isUserEvent('input.type.compose'),
  );
}
