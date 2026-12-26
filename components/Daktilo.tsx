'use client';

import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState, type Transaction } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { ink, strikePrevious, struckRanges } from '@/lib/ink';
import { loadSettings, storeSettings, type Settings } from '@/lib/settings';
import { blankSheet, fileName, lastSheet, saveSheet, toMarkdown, type Sheet } from '@/lib/sheets';
import { DaktiloSound } from '@/lib/sound';
import { Adjust, Drawer } from './Controls';
import { Machine, type MachineHandle } from './Machine';

/** The bell rings this many characters before the margin. */
const BELL_BEFORE = 7;
const LINE_WIDTH = 62;

function isLampHour() {
  const hour = new Date().getHours();
  return hour < 7 || hour >= 18;
}

export default function Daktilo() {
  const [sheet, setSheet] = useState<Sheet>(() => lastSheet(localStorage));
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [lampHour, setLampHour] = useState(isLampHour);
  const [notice, setNotice] = useState('');
  const [sound] = useState(() => new DaktiloSound());

  const room = useRef<HTMLElement>(null);
  const carriage = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const printout = useRef<HTMLPreElement>(null);
  const machine = useRef<MachineHandle>(null);
  const view = useRef<EditorView | null>(null);
  const feed = useRef(0);
  const held = useRef(false);
  const place = useRef({ x: 0, column: 0 });
  const saving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dirty = useRef(false);

  const snapshot = useCallback(
    (): Sheet => ({
      id: sheet.id,
      text: view.current?.state.doc.toString() ?? sheet.text,
      struck: view.current ? struckRanges(view.current.state) : sheet.struck,
      updated: Date.now(),
    }),
    [sheet],
  );

  const save = useCallback(() => {
    clearTimeout(saving.current);
    if (!dirty.current) return;
    const kept = saveSheet(localStorage, snapshot());
    dirty.current = !kept;
    setNotice(kept ? '' : 'This page could not be saved in the browser. Use “Save file” to keep a copy.');
  }, [snapshot]);

  /** Bring the caret back to the strike point: carriage sideways, paper up or down. */
  const align = useEffectEvent((typed: '' | 'char' | 'return', retry = true) => {
    const editor = view.current;
    if (!editor || held.current || !editor.state.selection.main.empty) return;
    editor.requestMeasure({
      key: 'carriage',
      read: () => {
        const head = editor.state.selection.main.head;
        const caret = editor.coordsAtPos(head, 1);
        const content = editor.contentDOM.getBoundingClientRect();
        const style = getComputedStyle(editor.contentDOM);
        if (!caret) return null;
        const scroller = editor.scrollDOM.getBoundingClientRect();
        const middle = (caret.top + caret.bottom) / 2;
        return {
          x: caret.left - content.left - content.width / 2,
          column: Math.round((caret.left - content.left - parseFloat(style.paddingLeft)) / editor.defaultCharacterWidth),
          rise: middle + editor.defaultLineHeight / 2 - (scroller.bottom - parseFloat(style.paddingBottom)),
          fits: content.width <= window.innerWidth,
        };
      },
      write: (m) => {
        if (!m) {
          if (!retry) return;
          const block = editor.lineBlockAt(editor.state.selection.main.head);
          editor.scrollDOM.scrollTop = block.bottom;
          requestAnimationFrame(() => align(typed, false));
          return;
        }
        const el = carriage.current;
        if (!el) return;
        const before = place.current;
        const wrapped = typed === 'char' && m.column < before.column - 1;
        const travel = Math.min(1, Math.abs(before.column - m.column) / LINE_WIDTH);
        if (typed === 'return' || wrapped) {
          el.dataset.move = 'return';
          sound.carriageReturn(travel, typed === 'return');
        } else {
          el.dataset.move = Math.abs(m.column - before.column) > 2 ? 'slide' : 'step';
          const bellAt = LINE_WIDTH - BELL_BEFORE;
          if (typed === 'char' && before.column < bellAt && m.column >= bellAt) sound.bell();
        }
        place.current = { x: m.x, column: m.column };
        const still = settings.carriage === 'still' && m.fits;
        el.style.setProperty('--shift', `${still ? 0 : -m.x}px`);
        room.current?.style.setProperty('--point', `${still ? m.x : 0}px`);
        feedPaper(editor, m.rise);
      },
    });
  });

  function feedPaper(editor: EditorView, rise: number) {
    cancelAnimationFrame(feed.current);
    if (Math.abs(rise) < 1) return;
    const scroller = editor.scrollDOM;
    const from = scroller.scrollTop;
    const long = Math.abs(rise) > 400 || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (long) {
      scroller.scrollTop = from + rise;
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 170));
      scroller.scrollTop = from + rise * (1 - (1 - t) ** 3);
      if (t < 1) feed.current = requestAnimationFrame(step);
    };
    feed.current = requestAnimationFrame(step);
  }

  const hear = useEffectEvent((transactions: readonly Transaction[]) => {
    let typed: '' | 'char' | 'return' = '';
    for (const tr of transactions) {
      if (tr.isUserEvent('strike')) {
        sound.strike('x');
        machine.current?.strike('x');
      } else if (tr.isUserEvent('delete')) sound.back();
      else if (tr.isUserEvent('input.paste') || tr.isUserEvent('input.drop')) sound.paper();
      else if (tr.isUserEvent('input') && tr.docChanged) {
        let inserted = '';
        tr.changes.iterChanges((_a, _b, _c, _d, text) => {
          inserted += text.toString();
        });
        if (inserted.includes('\n')) typed = 'return';
        else if (inserted) {
          typed = 'char';
          const char = [...inserted].at(-1)!;
          sound.strike(char);
          machine.current?.strike(char);
        }
      }
    }
    return typed;
  });

  const changed = useEffectEvent(() => {
    dirty.current = true;
    clearTimeout(saving.current);
    saving.current = setTimeout(save, 500);
    if (room.current) room.current.dataset.writing = '';
  });
  const backspace = useEffectEvent((editor: EditorView) =>
    settings.mistakes === 'strike' ? strikePrevious(editor) : false,
  );
  const flush = useEffectEvent(() => save());

  // Wind the sheet into the machine.
  useEffect(() => {
    const editor = new EditorView({
      parent: paper.current!,
      state: EditorState.create({
        doc: sheet.text,
        selection: { anchor: sheet.text.length },
        extensions: [
          history(),
          keymap.of([{ key: 'Backspace', run: (v) => backspace(v) }, ...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          placeholder('Begin anywhere.'),
          EditorView.contentAttributes.of({ 'aria-label': 'Your page', spellcheck: 'false' }),
          ink(sheet.struck, sheet.text.length),
          // The carriage does the scrolling.
          EditorView.scrollHandler.of(() => true),
          EditorView.updateListener.of((update) => {
            const typed = hear(update.transactions);
            const struck = update.transactions.some((tr) => tr.effects.length > 0);
            if (update.docChanged || struck) changed();
            if (update.docChanged || update.selectionSet || update.geometryChanged) align(typed);
          }),
        ],
      }),
    });
    view.current = editor;
    place.current = { x: 0, column: 0 };
    editor.focus();
    align('');

    const stopFeed = () => cancelAnimationFrame(feed.current);
    editor.scrollDOM.addEventListener('wheel', stopFeed, { passive: true });
    editor.scrollDOM.addEventListener('touchmove', stopFeed, { passive: true });
    // Slugs change width once the real font arrives.
    let gone = false;
    void document.fonts.ready.then(() => {
      if (gone) return;
      editor.requestMeasure();
      align('');
    });
    return () => {
      gone = true;
      flush();
      stopFeed();
      editor.destroy();
      view.current = null;
    };
  }, [sheet]);

  useEffect(() => {
    storeSettings(settings);
    sound.setVolume(settings.volume);
    sound.setMachine(settings.machine);
    sound.setRain(settings.rain);
    align('');
  }, [settings, sound]);

  useEffect(() => {
    const wake = () => {
      if (settings.volume > 0) sound.wake();
    };
    const release = () => {
      if (!held.current) return;
      held.current = false;
      align('');
    };
    const hide = () => flush();
    const resize = () => {
      room.current?.style.setProperty('--h', `${window.visualViewport?.height ?? window.innerHeight}px`);
      align('');
    };
    const print = () => {
      if (printout.current) printout.current.textContent = toMarkdown(snapshot());
    };
    resize();
    const clock = setInterval(() => setLampHour(isLampHour()), 60_000);
    window.addEventListener('pointerdown', wake);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('beforeprint', print);
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    return () => {
      clearInterval(clock);
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('pagehide', hide);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('beforeprint', print);
      window.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('resize', resize);
    };
  }, [settings.volume, snapshot, sound]);

  useEffect(() => () => sound.dispose(), [sound]);

  const refocus = useCallback(() => view.current?.focus(), []);

  const pressKey = useCallback((char: string) => {
    const editor = view.current;
    if (!editor) return;
    editor.focus();
    editor.dispatch(editor.state.replaceSelection(char), { userEvent: 'input.type' });
  }, []);

  const swap = (next: Sheet) => {
    if (next.id === sheet.id) return refocus();
    save();
    sound.paper();
    setSheet(next);
  };

  const newSheet = () => {
    if (!view.current?.state.doc.toString().trim()) return refocus();
    swap(blankSheet());
  };

  const say = (message: string) => {
    setNotice(message);
    setTimeout(() => setNotice((now) => (now === message ? '' : now)), 2500);
    refocus();
  };

  const copy = () =>
    navigator.clipboard.writeText(toMarkdown(snapshot())).then(
      () => say('Copied.'),
      () => say('The browser blocked copying. Select the text and copy it instead.'),
    );

  const saveFile = () => {
    const page = snapshot();
    const url = URL.createObjectURL(new Blob([toMarkdown(page)], { type: 'text/markdown' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName(page.text);
    link.click();
    URL.revokeObjectURL(url);
    refocus();
  };

  const lamp = settings.light === 'lamp' || (settings.light === 'clock' && lampHour);

  return (
    <main
      ref={room}
      className="room"
      data-machine={settings.machine}
      data-light={lamp ? 'lamp' : 'day'}
      data-keys={settings.keys ? 'shown' : 'hidden'}
      data-rain={settings.rain || undefined}
      onPointerMove={() => delete room.current?.dataset.writing}
    >
      <div className="window-light" aria-hidden="true" />
      <div className="desk" aria-hidden="true" />

      <div className="carriage" ref={carriage}>
        <div className="platen" aria-hidden="true">
          <span className="lever" />
          <span className="knob knob-left" />
          <span className="roller" />
          <span className="knob knob-right" />
        </div>
        <div
          className="paper"
          ref={paper}
          onPointerDown={() => {
            held.current = true;
          }}
        />
        <div className="curl" aria-hidden="true" />
      </div>

      <Machine ref={machine} onKey={pressKey} />

      <nav className="controls" aria-label="Page">
        <button popoverTarget="drawer">Drawer</button>
        <button onClick={newSheet}>New sheet</button>
        <span className="gap" />
        <button onClick={copy}>Copy</button>
        <button onClick={saveFile}>Save file</button>
        <button onClick={() => window.print()}>Print</button>
        <button popoverTarget="adjust">Adjust</button>
      </nav>

      <p className="notice" role="status">
        {notice}
      </p>

      <Drawer
        currentId={sheet.id}
        onBeforeOpen={save}
        onPick={swap}
        onClosed={refocus}
        onRemoved={(id) => {
          if (id !== sheet.id) return;
          dirty.current = false;
          clearTimeout(saving.current);
          setSheet(blankSheet());
        }}
      />
      <Adjust
        settings={settings}
        onChange={(patch) => setSettings((now) => ({ ...now, ...patch }))}
        onTry={() => setTimeout(() => [0, 130, 290].forEach((ms, i) => setTimeout(() => sound.strike('dak'[i]), ms)))}
        onClosed={refocus}
      />
      <pre className="printout" ref={printout} />
    </main>
  );
}
