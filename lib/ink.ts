import { invertedEffects } from '@codemirror/commands';
import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension, type Transaction } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';

type Range = { from: number; to: number };

const mapRange = (r: Range, change: { mapPos(pos: number, assoc?: number): number }) => {
  const from = change.mapPos(r.from, 1);
  const to = change.mapPos(r.to, -1);
  return from < to ? { from, to } : undefined;
};
const strikeOut = StateEffect.define<Range>({ map: mapRange });
const unstrike = StateEffect.define<Range>({ map: mapRange });

const struckMark = Decoration.mark({});

const struckField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    marks = marks.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(strikeOut)) {
        marks = marks.update({ add: [struckMark.range(effect.value.from, effect.value.to)] });
      } else if (effect.is(unstrike)) {
        const { from, to } = effect.value;
        marks = marks.update({ filter: (a, b) => !(a === from && b === to) });
      }
    }
    return marks;
  },
});

const undoStrikes = invertedEffects.of((tr) =>
  tr.effects.flatMap((e) =>
    e.is(strikeOut) ? [unstrike.of(e.value)] : e.is(unstrike) ? [strikeOut.of(e.value)] : [],
  ),
);

/** Where the last x of a transaction landed, if it struck anything out. */
export function struckAt(tr: Transaction): number | null {
  const hit = tr.effects.findLast((e) => e.is(strikeOut));
  return hit ? hit.value.from : null;
}

/** The letter just typed: it stays invisible until its typebar reaches the paper. */
const freshField = StateField.define<number>({
  create: () => -1,
  update: (_, tr) => (tr.isUserEvent('input.type') && tr.docChanged ? tr.newSelection.main.head - 1 : -1),
});

export function struckRanges(state: EditorState): [number, number][] {
  const ranges: [number, number][] = [];
  state.field(struckField).between(0, state.doc.length, (from, to) => {
    const last = ranges[ranges.length - 1];
    if (last && last[1] >= from) last[1] = Math.max(last[1], to);
    else ranges.push([from, to]);
  });
  return ranges;
}

/**
 * Backspace on a machine without correction tape: step back and x over the letter.
 * An empty line can still be wound back.
 */
export function strikePrevious(view: EditorView): boolean {
  const { state } = view;
  const { main } = state.selection;
  const line = state.doc.lineAt(main.head);
  if (!main.empty) {
    const effects = [];
    for (let pos = main.from; pos < main.to; pos++) {
      const char = state.sliceDoc(pos, pos + 1);
      if (char !== '\n' && !isStruck(state, pos)) effects.push(strikeOut.of({ from: pos, to: pos + 1 }));
    }
    view.dispatch({ effects, selection: { anchor: main.to }, userEvent: 'strike' });
    return true;
  }
  if (line.length === 0) return false;
  let pos = main.head;
  while (pos > line.from && isStruck(state, pos - 1)) pos--;
  if (pos === line.from) return true;
  // Keep surrogate pairs together.
  const code = state.sliceDoc(pos - 1, pos).charCodeAt(0);
  const from = code >= 0xdc00 && code <= 0xdfff ? Math.max(line.from, pos - 2) : pos - 1;
  view.dispatch({ effects: strikeOut.of({ from, to: pos }), userEvent: 'strike' });
  return true;
}

function isStruck(state: EditorState, pos: number) {
  let found = false;
  state.field(struckField).between(pos, pos + 1, (from, to) => {
    if (from <= pos && to > pos) {
      found = true;
      return false;
    }
  });
  return found;
}

const INK = Array.from({ length: 7 }, (_, i) => Decoration.mark({ class: `ink ink${i}` }));
const STRUCK_INK = Array.from({ length: 7 }, (_, i) => Decoration.mark({ class: `ink ink${i} struck` }));

const FRESH_INK = Array.from({ length: 7 }, (_, i) => Decoration.mark({ class: `ink ink${i} fresh` }));

/** No two letters take the ribbon the same way, but a letter never changes once typed. */
function inkFor(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc } = view.state;
  const fresh = view.state.field(freshField);
  for (const { from, to } of view.visibleRanges) {
    const struck = new Set<number>();
    view.state.field(struckField).between(from, to, (a, b) => {
      for (let i = a; i < b; i++) struck.add(i);
    });
    for (let pos = from; pos < to; ) {
      const line = doc.lineAt(pos);
      const end = Math.min(line.to, to);
      const text = line.text.slice(pos - line.from, end - line.from);
      let at = pos;
      for (const char of text) {
        const isOut = struck.has(at);
        if (isOut || char.trim()) {
          const column = at - line.from;
          const grain = ((column * 7919) ^ ((char.codePointAt(0) ?? 0) * 31) ^ (line.number * 131)) % 7;
          const mark = at + char.length - 1 === fresh ? FRESH_INK : isOut ? STRUCK_INK : INK;
          builder.add(at, at + char.length, mark[Math.abs(grain)]);
        }
        at += char.length;
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const inkPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = inkFor(view);
    }
    update(update: ViewUpdate) {
      // Leave the DOM alone while an accent or IME is mid-composition.
      if (update.view.composing) this.decorations = this.decorations.map(update.changes);
      else if (update.docChanged || update.viewportChanged || update.transactions.length)
        this.decorations = inkFor(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

export function ink(struck: [number, number][], length: number): Extension {
  const marks = struck
    .filter(([from, to]) => from >= 0 && from < to && to <= length)
    .flatMap(([from, to]) =>
      Array.from({ length: to - from }, (_, i) => struckMark.range(from + i, from + i + 1)),
    );
  return [freshField, struckField.init(() => Decoration.set(marks, true)), undoStrikes, inkPlugin];
}
