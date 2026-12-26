'use client';

import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { EditorState, type Transaction } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { ink, strikePrevious, struckAt, struckRanges } from '@/lib/ink';
import { loadSettings, storeSettings, type Settings } from '@/lib/settings';
import { blankSheet, fileName, lastSheet, saveSheet, toMarkdown, type Sheet } from '@/lib/sheets';
import { keyFor } from '@/lib/keys';
import { DaktiloSound, returnSeconds } from '@/lib/sound';
import { Stage } from '@/lib/stage';
import { Adjust, Drawer } from './Controls';
import { LetterPanel } from './LetterPanel';

/** The bell rings this many characters before the margin. */
const BELL_BEFORE = 7;
const LINE_WIDTH = 62;
/** Distance from the bottom of the text window to the middle of the line being written. */
const LINE_FOOT = 26;

function isLampHour() {
  const hour = new Date().getHours();
  return hour < 7 || hour >= 18;
}

export default function Daktilo() {
  const [sheet, setSheet] = useState<Sheet>(() => lastSheet(localStorage));
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [lampHour, setLampHour] = useState(isLampHour);
  const [notice, setNotice] = useState('');
  const [flat, setFlat] = useState(false);
  const [sound] = useState(() => new DaktiloSound());

  const room = useRef<HTMLElement>(null);
  const carriage = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const printout = useRef<HTMLPreElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const lastDown = useRef<{ code: string; at: number } | null>(null);
  const holding = useRef(new Map<string, string>());
  /** While x-ing out, the machine works on an earlier letter than the caret. */
  const aim = useRef<number | null>(null);
  const homing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stickyShift = useRef(false);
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

  const typeKey = useCallback((char: string) => {
    const editor = view.current;
    if (!editor) return;
    editor.focus();
    if (stickyShift.current) {
      char = char.toLocaleUpperCase('tr');
      stickyShift.current = false;
      stage.current?.setShift(false);
    }
    editor.dispatch(editor.state.replaceSelection(char), { userEvent: 'input.type' });
  }, []);

  /** Bring the caret back to the strike point: carriage sideways, paper up or down. */
  const align = useEffectEvent((typed: '' | 'char' | 'return', retry = true) => {
    const editor = view.current;
    if (!editor || held.current || !editor.state.selection.main.empty) return;
    editor.requestMeasure({
      key: 'carriage',
      read: () => {
        const head = aim.current ?? editor.state.selection.main.head;
        const caret = editor.coordsAtPos(head, 1);
        const content = editor.contentDOM.getBoundingClientRect();
        const style = getComputedStyle(editor.contentDOM);
        if (!caret) return null;
        const scroller = editor.scrollDOM.getBoundingClientRect();
        const middle = (caret.top + caret.bottom) / 2;
        return {
          // The type lands in the middle of its space, not on the edge of it.
          x: caret.left + editor.defaultCharacterWidth / 2 - content.left - content.width / 2,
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
        const before = place.current;
        const wrapped = typed === 'char' && m.column < before.column - 1;
        const travel = Math.min(1, Math.abs(before.column - m.column) / LINE_WIDTH);
        const still = settings.carriage === 'still' && m.fits;
        const px = still ? 0 : -m.x;
        if (typed === 'return' || wrapped) {
          sound.carriageReturn(travel, typed === 'return');
          stage.current?.pullLever(returnSeconds(travel));
          moveCarriage(px, 'return', returnSeconds(travel));
        } else {
          const far = Math.abs(m.column - before.column) > 2;
          if (typed === 'char' && !far && stage.current) stage.current.advance(px);
          else moveCarriage(px, far ? 'slide' : 'step', far ? 0.28 : 0.05);
          const bellAt = LINE_WIDTH - BELL_BEFORE;
          if (typed === 'char' && before.column < bellAt && m.column >= bellAt) sound.bell();
        }
        place.current = { x: m.x, column: m.column };
        stage.current?.setPoint(still ? m.x : 0);
        feedPaper(editor, m.rise);
      },
    });
  });

  function moveCarriage(px: number, move: 'step' | 'slide' | 'return', seconds: number) {
    // Without WebGL there is no frame loop to follow, so the sheet simply goes there.
    if (stage.current) stage.current.moveCarriage(px, move, seconds);
    else carriage.current?.style.setProperty('--shift', `${px}px`);
  }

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
      const t = Math.min(1, Math.max(0, (now - start) / 100));
      scroller.scrollTop = from + rise * (1 - (1 - t) ** 3);
      if (t < 1) feed.current = requestAnimationFrame(step);
    };
    feed.current = requestAnimationFrame(step);
  }

  /** Hit a key and, if a real one is behind it, keep it down until that one comes up. */
  function press(char: string) {
    const key = keyFor(char);
    const down = lastDown.current;
    const held = down !== null && performance.now() - down.at < 120;
    if (held) holding.current.set(down.code, key);
    stage.current?.strike(char, sound.strike(char));
    if (held) return;
    setTimeout(() => {
      stage.current?.release(key);
      sound.release(key);
    }, 65 + Math.random() * 45);
  }

  const letGo = useCallback(
    (code: string) => {
      const key = holding.current.get(code);
      if (key === undefined) return;
      holding.current.delete(code);
      stage.current?.release(key);
      sound.release(key);
    },
    [sound],
  );

  const hear = useEffectEvent((transactions: readonly Transaction[]) => {
    let typed: '' | 'char' | 'return' = '';
    for (const tr of transactions) {
      if (tr.isUserEvent('strike')) {
        aim.current = struckAt(tr);
        clearTimeout(homing.current);
        // Step back to the letter, x it out, then return to where you were.
        setTimeout(() => press('x'), 60);
        homing.current = setTimeout(() => {
          aim.current = null;
          align('');
        }, 420);
      } else if (tr.isUserEvent('delete')) sound.back();
      else if (tr.isUserEvent('input.paste') || tr.isUserEvent('input.drop')) sound.paper();
      else if (tr.isUserEvent('input') && tr.docChanged) {
        let inserted = '';
        tr.changes.iterChanges((_a, _b, _c, _d, text) => {
          inserted += text.toString();
        });
        aim.current = null;
        clearTimeout(homing.current);
        if (inserted.includes('\n')) typed = 'return';
        else if (inserted) {
          typed = 'char';
          const char = [...inserted].at(-1)!;
          press(char);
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
  const atMargin = useEffectEvent((text: string) => {
    const editor = view.current;
    if (settings.margin !== 'locks' || text.includes('\n') || !editor?.state.selection.main.empty) return false;
    const { main } = editor.state.selection;
    const column = main.head - editor.moveToLineBoundary(main, false).head;
    const style = getComputedStyle(editor.contentDOM);
    const room = editor.contentDOM.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    // Leave the last space free, or the line would wrap before the lock could hold it.
    if (column < Math.floor(room / editor.defaultCharacterWidth) - 1) return false;
    sound.locked();
    return true;
  });
  const backspace = useEffectEvent((editor: EditorView) =>
    settings.mistakes === 'strike' ? strikePrevious(editor) : false,
  );
  const flush = useEffectEvent(() => save());

  const showSheet = useEffectEvent(() => {
    const editor = view.current;
    if (!editor) return;
    const scroller = editor.scrollDOM.getBoundingClientRect();
    stage.current?.setSheet(scroller.bottom - LINE_FOOT - editor.contentDOM.getBoundingClientRect().top);
  });

  const refit = useEffectEvent(() => {
    const el = room.current;
    const sheetEl = carriage.current;
    if (!el || !sheetEl) return;
    const height = window.visualViewport?.height ?? window.innerHeight;
    el.style.setProperty('--h', `${height}px`);
    stage.current?.layout(el.clientWidth, height, sheetEl.offsetHeight - LINE_FOOT, sheetEl.offsetWidth);
    align('');
  });

  const lamp = settings.light === 'lamp' || (settings.light === 'clock' && lampHour);

  const dress = useEffectEvent(() => {
    stage.current?.setLook(settings.machine, lamp);
    refit();
    showSheet();
  });

  // Set the machine on the desk. Declared before the sheet, which reports its size to it.
  useEffect(() => {
    let built: Stage;
    try {
      built = new Stage(canvas.current!, {
        onKey: (char) => {
          if (char === 'shiftL' || char === 'shiftR') {
            stickyShift.current = !stickyShift.current;
            sound.shift(stickyShift.current);
            stage.current?.setShift(stickyShift.current, char);
            return;
          }
          lastDown.current = { code: 'pointer', at: performance.now() };
          typeKey(char);
        },
        onKeyUp: () => letGo('pointer'),
        onLever: () => typeKey('\n'),
        onCarriage: (px) => carriage.current?.style.setProperty('--shift', `${px}px`),
      });
    } catch {
      queueMicrotask(() => setFlat(true));
      return;
    }
    stage.current = built;
    dress();
    return () => {
      stage.current = null;
      built.dispose();
    };
  }, [letGo, sound, typeKey]);

  useEffect(() => {
    let shifted = false;
    const shift = (e: KeyboardEvent) => {
      if (!view.current?.hasFocus) return;
      const on = e.shiftKey || e.getModifierState('CapsLock');
      if (on === shifted) return;
      shifted = on;
      sound.shift(on);
      stage.current?.setShift(on, e.code === 'ShiftRight' ? 'shiftR' : 'shiftL');
    };
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      shift(e);
      if (e.repeat) return;
      letGo(e.code);
      lastDown.current = { code: e.code, at: performance.now() };
    };
    const up = (e: KeyboardEvent) => {
      shift(e);
      // An x is struck a moment after Backspace; by then a quick tap is already over.
      if (lastDown.current?.code === e.code) lastDown.current = null;
      letGo(e.code);
    };
    const allUp = () => {
      shifted = false;
      stage.current?.setShift(false);
      [...holding.current.keys()].forEach(letGo);
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', allUp);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', allUp);
    };
  }, [letGo, sound]);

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
          EditorView.domEventHandlers({
            // One press, one letter: a typebar has to fall back before it can strike again.
            keydown: (e) => {
              const prints = e.key.length === 1 && !e.ctrlKey && !e.metaKey;
              if (!e.repeat || !(prints || e.key === 'Enter')) return false;
              e.preventDefault();
              return true;
            },
          }),
          EditorView.inputHandler.of((_view, _from, _to, text) => atMargin(text)),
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
    const followSheet = () => showSheet();
    followSheet();
    editor.scrollDOM.addEventListener('scroll', followSheet, { passive: true });
    const sized = new ResizeObserver(followSheet);
    sized.observe(editor.contentDOM);
    sized.observe(editor.scrollDOM);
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
      sized.disconnect();
      editor.destroy();
      view.current = null;
    };
  }, [sheet]);

  useEffect(() => stage.current?.setLook(settings.machine, lamp), [settings.machine, lamp]);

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
    const resize = () => refit();
    const print = () => {
      if (printout.current) printout.current.textContent = toMarkdown(snapshot());
    };
    resize();
    // The sheet is measured in characters, so it changes size with the font.
    const sized = new ResizeObserver(resize);
    sized.observe(carriage.current!);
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
      sized.disconnect();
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

  useEffect(() => {
    sound.load();
    return () => sound.dispose();
  }, [sound]);

  const refocus = useCallback(() => view.current?.focus(), []);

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

  return (
    <main
      ref={room}
      className="room"
      data-machine={settings.machine}
      data-light={lamp ? 'lamp' : 'day'}
      data-keys={settings.keys ? 'shown' : 'hidden'}
      data-flat={flat || undefined}
      onPointerMove={() => delete room.current?.dataset.writing}
    >
      <canvas className="stage" ref={canvas} aria-hidden="true" />

      <div className="carriage" ref={carriage}>
        <div
          className="paper"
          ref={paper}
          onPointerDown={() => {
            held.current = true;
          }}
        />
      </div>

      <nav className="controls" aria-label="Page">
        <button popoverTarget="drawer">Drawer</button>
        <button onClick={newSheet}>New sheet</button>
        <span className="gap" />
        <button popoverTarget="letter">Send</button>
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
        onTry={() => setTimeout(() => [0, 130, 290].forEach((ms, i) => setTimeout(() => press('dak'[i]), ms)))}
        onClosed={refocus}
      />
      <LetterPanel machine={settings.machine} page={snapshot} onSent={() => sound.bell()} onClosed={refocus} />
      <pre className="printout" ref={printout} />
    </main>
  );
}
