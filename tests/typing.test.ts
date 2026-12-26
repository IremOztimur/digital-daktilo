import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deleteCharBackward, deleteLine, standardKeymap } from '@codemirror/commands';
import { EditorState, type TransactionSpec } from '@codemirror/state';
import { ink, struckRanges } from '../lib/ink.ts';
import { readSheet, saveSheet, toMarkdown } from '../lib/sheets.ts';
import { afterSip, FULL, isEmpty, Tea } from '../lib/tea.ts';
import { backKey, permanentInk, returnKey, sameLetter, strikeKey } from '../lib/typing.ts';
import { Vector3 } from 'three';

const page = (doc: string, at = doc.length) =>
  EditorState.create({ doc, selection: { anchor: at }, extensions: [ink([], doc.length), permanentInk()] });
const typed = (state: EditorState, keys: string) => [...keys].reduce((s, k) => s.update(strikeKey(s, k)).state, state);
const back = (state: EditorState, n: number) => {
  for (let i = 0; i < n; i++) state = state.update(backKey(state, state.doc.lineAt(state.selection.main.head).from) ?? {}).state;
  return state;
};

test('backspace moves back and erases nothing', () => {
  const state = back(typed(page(''), 'selam'), 3);
  assert.equal(state.doc.toString(), 'selam');
  assert.equal(state.selection.main.head, 2);
  assert.equal(backKey(page('a\nb', 2), 2), null);
});

test('typing over a letter prints on top of it', () => {
  const state = typed(back(typed(page(''), 'bir gün'), 3), 'xyx');
  assert.equal(state.doc.toString(), 'bir gün');
  assert.deepEqual(struckRanges(state), [[4, 7, 'xyx']]);
  assert.equal(state.selection.main.head, 7);
  assert.equal(toMarkdown({ text: state.doc.toString(), struck: struckRanges(state) }), 'bir ~~gün~~');
});

test('bare paper between words takes ink, the space bar takes none away', () => {
  assert.equal(typed(page('a c', 1), 'b').doc.toString(), 'abc');
  const spaced = typed(page('abc', 0), '  ');
  assert.equal(spaced.doc.toString(), 'abc');
  assert.equal(spaced.selection.main.head, 2);
  assert.deepEqual(struckRanges(typed(page('abc', 0), 'a')), []);
});

test('enter never splits what is written', () => {
  const middle = page('one two\nthree', 3);
  const next = middle.update(returnKey(middle, 7)).state;
  assert.equal(next.doc.toString(), 'one two\nthree');
  assert.equal(next.selection.main.head, 8);
  const last = page('one');
  assert.equal(last.update(returnKey(last, 3)).state.doc.toString(), 'one\n');
});

test('no command, cut or replacement gets past the ink', () => {
  const state = page('kalıcı');
  const all = { ...state.selection.main, from: 0, to: 6 };
  const attempts: TransactionSpec[] = [
    { changes: { from: 0, to: 6 }, userEvent: 'delete.cut' },
    { changes: { from: 2, insert: 'zz' }, userEvent: 'input.type' },
    { changes: { from: 0, to: 6, insert: 'new' }, userEvent: 'input.paste' },
  ];
  for (const spec of attempts) assert.equal(state.update(spec).state.doc.toString(), 'kalıcı');
  const commands = [deleteCharBackward, deleteLine, ...standardKeymap.flatMap((k) => (k.run ? [k.run] : []))];
  let now = state.update({ selection: { anchor: all.from, head: all.to } }).state;
  const view = { get state() { return now; }, dispatch: (tr: TransactionSpec) => { now = ('state' in tr ? tr : now.update(tr)).state as EditorState; } };
  // Commands that need a real view can't change text here either; the ones that don't must not.
  for (const run of commands) try { run(view as never); } catch {}
  assert.equal(now.doc.toString(), 'kalıcı');
});

test('nothing can be pasted, not even on bare paper', () => {
  const state = page('one');
  assert.equal(state.update({ changes: { from: 3, insert: ' two' }, userEvent: 'input.paste' }).state.doc.toString(), 'one');
});

test('an accent may finish its own letter, not another', () => {
  assert.ok(sameLetter('a', 'â') && !sameLetter('a', 'e'));
});

test('a glass is empty after five sips', () => {
  let level = FULL;
  let sips = 0;
  while (!isEmpty(level)) {
    const next = afterSip(level);
    assert.ok(next < level);
    level = next;
    sips++;
  }
  assert.equal(sips, 5);
});

test('tea stays level when the glass leans', () => {
  const tea = new Tea();
  const lean = 0.35;
  const up = new Vector3(0, Math.cos(lean), -Math.sin(lean));
  tea.pour(3, up);
  const at = tea.geometry.attributes.position;
  const edge = Array.from({ length: 64 }, (_, c) => new Vector3().fromBufferAttribute(at, 1 + 22 * 64 + c).dot(up));
  assert.ok(Math.max(...edge) - Math.min(...edge) < 0.02);
});

test('a sheet keeps its paper, and an unknown one is ignored', () => {
  const kept = new Map<string, string>();
  const store = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() { return kept.size; },
  };
  saveSheet(store, { id: 'a', text: 'x', struck: [], paper: 'kraft', updated: 1 });
  assert.equal(readSheet(store, 'a')?.paper, 'kraft');
  store.setItem('daktilo.sheet.b', JSON.stringify({ text: 'y', paper: 'toString' }));
  assert.equal(readSheet(store, 'b')?.paper, undefined);
});
