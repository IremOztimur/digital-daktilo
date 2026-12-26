import { RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import type { Struck } from './sheets.ts';

interface Over {
  from: number;
  to: number;
  over: string;
}

/** One letter printed on top of another. */
export const strikeOver = StateEffect.define<Over>({
  map: ({ from, to, over }, change) => {
    const start = change.mapPos(from, 1);
    const end = change.mapPos(to, -1);
    return start < end ? { from: start, to: end, over } : undefined;
  },
});

const struckMark = (over: string) => Decoration.mark({ over });

const struckField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    marks = marks.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(strikeOver)) continue;
      const { from, to, over } = effect.value;
      marks = marks.update({ filter: (a, b) => b <= from || a >= to, add: [struckMark(over).range(from, to)] });
    }
    return marks;
  },
});

/** The letter just typed: it stays invisible until its typebar reaches the paper. */
const freshField = StateField.define<number>({
  create: () => -1,
  update: (_, tr) => (tr.isUserEvent('input.type') && tr.docChanged ? tr.newSelection.main.head - 1 : -1),
});

export function struckRanges(state: EditorState): Struck[] {
  const ranges: Struck[] = [];
  state.field(struckField).between(0, state.doc.length, (from, to, mark) => {
    // One overprinted letter for each place in the text, so the two stay in step.
    const over = mark.spec.over.length === 1 ? mark.spec.over.repeat(to - from) : 'x'.repeat(to - from);
    const last = ranges[ranges.length - 1];
    if (last && last[1] === from) {
      last[1] = to;
      last[2] += over;
    } else ranges.push([from, to, over]);
  });
  return ranges;
}

const INK = Array.from({ length: 7 }, (_, i) => Decoration.mark({ class: `ink ink${i}` }));
const struckInk = (grain: number, over: string) =>
  Decoration.mark({ class: `ink ink${grain} struck`, attributes: { 'data-over': over } });

const FRESH_INK = Array.from({ length: 7 }, (_, i) => Decoration.mark({ class: `ink ink${i} fresh` }));

/** No two letters take the ribbon the same way, but a letter never changes once typed. */
function inkFor(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc } = view.state;
  const fresh = view.state.field(freshField);
  for (const { from, to } of view.visibleRanges) {
    const struck = new Map<number, string>();
    view.state.field(struckField).between(from, to, (a, _b, mark) => void struck.set(a, mark.spec.over));
    for (let pos = from; pos < to; ) {
      const line = doc.lineAt(pos);
      const end = Math.min(line.to, to);
      const text = line.text.slice(pos - line.from, end - line.from);
      let at = pos;
      for (const char of text) {
        const over = struck.get(at);
        if (over || char.trim()) {
          const column = at - line.from;
          const grain = Math.abs(((column * 7919) ^ ((char.codePointAt(0) ?? 0) * 31) ^ (line.number * 131)) % 7);
          const mark = over ? struckInk(grain, over) : (at + char.length - 1 === fresh ? FRESH_INK : INK)[grain];
          builder.add(at, at + char.length, mark);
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

export function ink(struck: Struck[], length: number): Extension {
  const marks = struck
    .filter(([from, to]) => from >= 0 && from < to && to <= length)
    .flatMap(([from, to, over]) =>
      Array.from({ length: to - from }, (_, i) => struckMark(over?.[i] ?? 'x').range(from + i, from + i + 1)),
    );
  return [freshField, struckField.init(() => Decoration.set(marks, true)), inkPlugin];
}
