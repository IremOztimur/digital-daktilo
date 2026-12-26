'use client';

import { cursorLineDown, cursorLineUp, standardKeymap } from '@codemirror/commands';
import { EditorState, Prec, type Transaction } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { ink, struckRanges } from '@/lib/ink';
import { loadDesk, loadSettings, storeDesk, storeSettings, type Settings } from '@/lib/settings';
import { blankSheet, fileName, lastSheet, removeSheet, saveSheet, toMarkdown, type Sheet } from '@/lib/sheets';
import { keyFor } from '@/lib/keys';
import { DaktiloSound, returnSeconds } from '@/lib/sound';
import { Stage, type Fate } from '@/lib/stage';
import { backKey, keystroke, permanentInk, returnKey, sameLetter, strikeKey } from '@/lib/typing';
import { Adjust, Drawer } from './Controls';
import { LetterPanel } from './LetterPanel';

/** The bell rings this many characters before the margin. */
const BELL_BEFORE = 7;
const LINE_WIDTH = 62;
/** Distance from the bottom of the text window to the middle of the line being written. */
const LINE_FOOT = 26;

/** Size of the machine that leaves some desk around it, and room for the tea, in a window like this one. */
function fitZoom(width: number, height: number) {
  return width > 720 && height > 520 ? Math.min(1.8, Math.max(0.78, Math.min(width / 1330, height / 945))) : 1;
}

/** The writing as it looks now, for the sheet that is about to leave the machine. */
function paintPage(g: CanvasRenderingContext2D, editor: EditorView, carriage: HTMLElement, above: number) {
  const frame = carriage.getBoundingClientRect();
  const top = frame.bottom - LINE_FOOT - above;
  const style = getComputedStyle(editor.contentDOM);
  g.font = `${style.fontSize} ${style.fontFamily}`;
  g.fillStyle = style.color;
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = g.measureText('x');
  const range = document.createRange();
  const texts = document.createTreeWalker(editor.contentDOM, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode as Text;
    const parent = node.parentElement!;
    if (parent.closest('.cm-placeholder')) continue;
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.bottom < Math.max(0, top) || box.top > frame.bottom) continue;
    const ink = parent.closest<HTMLElement>('.ink');
    g.globalAlpha = ink ? Number(getComputedStyle(ink).opacity) : 1;
    const over = ink?.dataset.over;
    for (let i = 0; i < node.length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const at = range.getBoundingClientRect();
      const y = (at.top + at.bottom + up - down) / 2 - top;
      g.fillText(node.data[i], at.left - frame.left, y);
      if (over) g.fillText(over[i] ?? over, at.left - frame.left, y);
    }
  }
  g.globalAlpha = 1;
}

/** One key on the page. */
function type(editor: EditorView, char: string) {
  const { main } = editor.state.selection;
  editor.dispatch(char === '\n' ? returnKey(editor.state, editor.moveToLineBoundary(main, true).head) : strikeKey(editor.state, char));
}

function isLampHour() {
  const hour = new Date().getHours();
  return hour < 7 || hour >= 18;
}

export default function Daktilo() {
  const [sheet, setSheet] = useState<Sheet>(() => lastSheet(localStorage));
  const [settings, setSettings] = useState<Settings>(() => {
    const kept = loadSettings();
    return { ...kept, paper: sheet.paper ?? kept.paper };
  });
  const [lampHour, setLampHour] = useState(isLampHour);
  const [notice, setNotice] = useState('');
  /** The page just thrown away, while it can still be taken back. */
  const [thrown, setThrown] = useState<Sheet | null>(null);
  const [flat, setFlat] = useState(false);
  const [opening, setOpening] = useState(() => settings.opening && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [sound] = useState(() => new DaktiloSound());

  const room = useRef<HTMLElement>(null);
  const carriage = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const printout = useRef<HTMLPreElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const lastDown = useRef<{ code: string; at: number } | null>(null);
  const holding = useRef(new Map<string, string>());
  const stickyShift = useRef(false);
  const locked = useRef<(char: string) => boolean>(() => false);
  const view = useRef<EditorView | null>(null);
  const feed = useRef(0);
  const held = useRef(false);
  /** The paper was rolled away from the caret to read something. It stays there until the next key. */
  const rolled = useRef(false);
  const place = useRef({ x: 0, column: 0 });
  const saving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dirty = useRef(false);
  const latest = useRef<() => void>(() => {});

  const snapshot = useCallback(
    (): Sheet => ({
      id: sheet.id,
      text: view.current?.state.doc.toString() ?? sheet.text,
      struck: view.current ? struckRanges(view.current.state) : sheet.struck,
      paper: settings.paper,
      ...(sheet.kept && { kept: true }),
      updated: Date.now(),
    }),
    [sheet, settings.paper],
  );

  const save = useCallback(() => {
    clearTimeout(saving.current);
    if (!dirty.current) return true;
    const kept = saveSheet(localStorage, snapshot());
    dirty.current = !kept;
    setNotice(kept ? '' : 'This page could not be saved in the browser. Use “Save file” to keep a copy.');
    return kept;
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
    if (!locked.current(char)) type(editor, char);
  }, []);

  /** Bring the caret back to the strike point: carriage sideways, paper up or down. */
  const align = useEffectEvent((typed: '' | 'char' | 'return' | 'move', retry = true) => {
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
          // The type lands in the middle of its space, not on the edge of it.
          x: caret.left + editor.defaultCharacterWidth / 2 - content.left - content.width / 2,
          column: Math.round((caret.left - content.left - parseFloat(style.paddingLeft)) / editor.defaultCharacterWidth),
          rise: middle + editor.defaultLineHeight / 2 - (scroller.bottom - parseFloat(style.paddingBottom)),
          fits: content.width <= window.innerWidth,
        };
      },
      write: (m) => {
        if (!m) {
          if (!retry || rolled.current) return;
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
        if (rolled.current) return;
        if (typed === 'move' && Math.abs(m.rise) > 5) sound.roll();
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
      const key = tr.annotation(keystroke);
      if (key === '\n') typed = 'return';
      else if (key) {
        typed = 'char';
        press([...key].at(-1)!);
      } else if (tr.isUserEvent('select.back')) sound.back();
      else if (tr.isUserEvent('input.type.compose') && tr.docChanged) {
        typed = 'char';
        press(tr.newDoc.sliceString(tr.newSelection.main.head - 1, tr.newSelection.main.head));
      }
    }
    return typed;
  });

  const flush = useEffectEvent(() => save());
  const keep = useCallback(() => latest.current(), []);

  const changed = useEffectEvent(() => {
    dirty.current = true;
    clearTimeout(saving.current);
    saving.current = setTimeout(keep, 500);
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
  const goBack = useEffectEvent((editor: EditorView) => {
    const step = backKey(editor.state, editor.moveToLineBoundary(editor.state.selection.main, false).head);
    if (step) editor.dispatch(step);
    else sound.locked();
    return true;
  });
  /** Everything the browser wants to put on the page goes through the keys. */
  const typedIn = useEffectEvent((editor: EditorView, from: number, to: number, text: string) => {
    if (editor.composing) return false;
    if (!text) return goBack(editor);
    // Holding a key to pick its accent swaps the letter that was just struck.
    if (to === from + 1 && sameLetter(editor.state.sliceDoc(from, to), text)) {
      editor.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, annotations: keystroke.of(text), userEvent: 'input.type' });
      return true;
    }
    if (!atMargin(text)) type(editor, text);
    return true;
  });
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
    el.style.setProperty('--zoom', `${fitZoom(el.clientWidth, height) * settings.size}`);
    // Its usual place; how far it has been dragged from there is the stage's own business.
    const strike = sheetEl.offsetHeight - LINE_FOOT - parseFloat(el.style.getPropertyValue('--desk-y') || '0');
    stage.current?.layout(el.clientWidth, height, strike, sheetEl.offsetWidth);
    align('');
  });

  const lamp = settings.light === 'lamp' || (settings.light === 'clock' && lampHour);

  const dress = useEffectEvent(() => {
    stage.current?.setLook(settings.machine, lamp);
    stage.current?.setPaper(settings.paper);
    refit();
    showSheet();
  });

  const hush = useEffectEvent((built: Stage) => opening && built.clearDesk());
  const begin = useEffectEvent((built: Stage) => {
    if (opening) void built.open();
    else built.prepareHand();
  });

  useEffect(() => {
    locked.current = (char) => atMargin(char);
  }, []);

  // Set the machine on the desk. Declared before the sheet, which reports its size to it.
  useEffect(() => {
    let built: Stage;
    try {
      built = new Stage(canvas.current!, near.current!, {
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
        onKnob: (lines) => {
          const editor = view.current;
          if (!editor) return;
          editor.focus();
          for (let i = 0; i < Math.abs(lines); i++) (lines < 0 ? cursorLineUp : cursorLineDown)(editor);
        },
        onCarriage: (px) => carriage.current?.style.setProperty('--shift', `${px}px`),
        onPlace: (x, y) => {
          const { style } = room.current!;
          if (style.getPropertyValue('--desk-x') !== `${x}px`) style.setProperty('--desk-x', `${x}px`);
          if (style.getPropertyValue('--desk-y') !== `${y}px`) style.setProperty('--desk-y', `${y}px`);
        },
        onDesk: (desk) => {
          storeDesk(desk);
          sound.thud();
        },
        onSip: (sip, swallow, down) => sound.drink(sip, swallow, down),
        onPour: (seconds) => sound.pour(seconds),
        onCue: (cue) => {
          // Before the first click or key the browser keeps sound back, and would play it all at once later.
          if (!navigator.userActivation?.hasBeenActive) return;
          if (cue === 'thud') sound.thud();
          else if (cue === 'clink') sound.clink();
          else if (cue === 'pour') sound.pour(1.7);
          else if (cue === 'ratchet') sound.roll();
          else sound.carriageReturn(0.5, true);
        },
        onFeed: (short) => {
          const el = room.current!;
          if (short === null) delete el.dataset.sheet;
          else el.dataset.sheet = short === 'out' ? 'out' : 'in';
          carriage.current?.style.setProperty('--feed', `${typeof short === 'number' ? short : 0}px`);
          // Part of the page was out of sight, so the editor may not have measured it.
          if (short === null) view.current?.requestMeasure();
        },
        onReady: () => {
          setOpening(false);
          view.current?.focus();
        },
      }, loadDesk());
    } catch {
      queueMicrotask(() => {
        setFlat(true);
        setOpening(false);
      });
      return;
    }
    stage.current = built;
    hush(built);
    dress();
    // The sheet is measured in letters, so wait until they are the right ones.
    void document.fonts.ready.then(() => stage.current === built && begin(built));
    return () => {
      stage.current = null;
      built.dispose();
    };
  }, [letGo, sound, typeKey]);

  // Any key or click finishes setting up, or changing the sheet, at once. The key itself is still typed.
  useEffect(() => {
    const hurry = () => stage.current?.hurry();
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    events.forEach((type) => window.addEventListener(type, hurry, { capture: true, passive: true }));
    return () => events.forEach((type) => window.removeEventListener(type, hurry, true));
  }, []);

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

  const say = (message: string) => {
    setNotice(message);
    setTimeout(() => setNotice((now) => (now === message ? '' : now)), 2500);
  };

  const refused = useEffectEvent((e: Event) => {
    e.preventDefault();
    if (e.type === 'dragstart') return;
    sound.locked();
    say(e.type === 'copy' || e.type === 'cut' ? 'Pages can’t be copied from the machine.' : 'Every word here is typed.');
  });

  // Wind the sheet into the machine.
  useEffect(() => {
    const refuse = (e: Event) => (refused(e), true);
    const editor = new EditorView({
      parent: paper.current!,
      state: EditorState.create({
        doc: sheet.text,
        selection: { anchor: sheet.text.length },
        extensions: [
          permanentInk(),
          Prec.high(keymap.of([
            { key: 'Enter', run: (v) => (type(v, '\n'), true), shift: (v) => (type(v, '\n'), true) },
            ...['Backspace', 'Shift-Backspace', 'Mod-Backspace', 'Alt-Backspace', 'Ctrl-h'].map((key) => ({ key, run: (v: EditorView) => goBack(v) })),
            // Nothing on this machine takes ink away.
            ...['Delete', 'Mod-Delete', 'Alt-Delete', 'Mod-z', 'Mod-Shift-z', 'Mod-y'].map((key) => ({ key, run: () => true })),
          ])),
          keymap.of(standardKeymap),
          EditorView.lineWrapping,
          EditorView.domEventHandlers({
            // One press, one letter: a typebar has to fall back before it can strike again.
            keydown: (e) => {
              const prints = e.key.length === 1 && !e.ctrlKey && !e.metaKey;
              if (!e.repeat || !(prints || e.key === 'Enter')) return false;
              e.preventDefault();
              return true;
            },
            beforeinput: (e) => {
              if (!/^(history|insertFrom(Paste|Drop|Yank))/.test(e.inputType)) return false;
              e.preventDefault();
              return true;
            },
            // Words get here by being typed, and stay on the page they were typed on.
            copy: refuse,
            cut: refuse,
            paste: refuse,
            drop: refuse,
            dragstart: refuse,
          }),
          EditorView.inputHandler.of((v, from, to, text) => typedIn(v, from, to, text)),
          placeholder('Begin anywhere.'),
          EditorView.contentAttributes.of({ 'aria-label': 'Your page', spellcheck: 'false', autocorrect: 'off' }),
          ink(sheet.struck, sheet.text.length),
          // The carriage does the scrolling.
          EditorView.scrollHandler.of(() => true),
          EditorView.updateListener.of((update) => {
            const typed = hear(update.transactions);
            const struck = update.transactions.some((tr) => tr.effects.length > 0);
            if (update.docChanged || struck) changed();
            // Lines that come into view while reading back change the page's measurements too.
            // That is no reason to pull the paper out of the reader's hands.
            if (update.docChanged || update.selectionSet || typed) {
              rolled.current = false;
              align(typed || 'move');
            } else if (update.geometryChanged) align('');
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
    // Rolling the paper by hand, over the sheet or over the machine. It comes to rest on a whole line.
    let resting: ReturnType<typeof setTimeout> | undefined;
    const roll = () => {
      stopFeed();
      rolled.current = true;
      clearTimeout(resting);
      resting = setTimeout(() => {
        if (!rolled.current) return;
        const { scrollHeight, clientHeight, scrollTop } = editor.scrollDOM;
        const over = (scrollHeight - clientHeight - scrollTop) % editor.defaultLineHeight;
        feedPaper(editor, over > editor.defaultLineHeight / 2 ? over - editor.defaultLineHeight : over);
      }, 160);
    };
    const rollOver = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      roll();
      editor.scrollDOM.scrollTop += e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? editor.defaultLineHeight : 1);
    };
    const machine = canvas.current!;
    rolled.current = false;
    editor.scrollDOM.addEventListener('wheel', roll, { passive: true });
    editor.scrollDOM.addEventListener('touchmove', roll, { passive: true });
    machine.addEventListener('wheel', rollOver, { passive: true });
    // Slugs change width once the real font arrives.
    let gone = false;
    void document.fonts.ready.then(() => {
      if (gone) return;
      editor.requestMeasure();
      align('');
    });
    return () => {
      gone = true;
      clearTimeout(resting);
      machine.removeEventListener('wheel', rollOver);
      flush();
      stopFeed();
      sized.disconnect();
      editor.destroy();
      view.current = null;
    };
  }, [sheet]);

  useEffect(() => stage.current?.setLook(settings.machine, lamp), [settings.machine, lamp]);
  useEffect(() => stage.current?.setPaper(settings.paper), [settings.paper]);
  useEffect(() => {
    latest.current = save;
  }, [save]);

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
  }, [settings.volume, settings.size, snapshot, sound]);

  useEffect(() => {
    sound.load();
    return () => sound.dispose();
  }, [sound]);

  const refocus = useCallback(() => view.current?.focus(), []);

  const swap = (next: Sheet) => {
    if (next.id === sheet.id) return refocus();
    // A page the browser could not store stays in the machine.
    if (!save()) return;
    // Taken out of the drawer, so it goes back there.
    const kept: Sheet = { ...next, kept: true };
    saveSheet(localStorage, kept);
    change(kept, 'kept');
  };

  const change = (next: Sheet, fate: Fate) => {
    const editor = view.current;
    const sheetEl = carriage.current;
    const moving = editor && sheetEl && stage.current?.changeSheet(fate, (g, above) => paintPage(g, editor, sheetEl, above));
    if (!moving) sound.paper();
    if (next.paper) setSettings((now) => ({ ...now, paper: next.paper! }));
    setSheet(next);
  };

  const newSheet = () => {
    if (!view.current?.state.doc.toString().trim()) return refocus();
    const page = snapshot();
    const next = blankSheet();
    const keeps = settings.keep || page.kept;
    clearTimeout(saving.current);
    if (keeps) {
      if (!saveSheet(localStorage, { ...page, kept: true })) {
        dirty.current = true;
        return void save();
      }
      say('Kept in the drawer.');
    } else {
      removeSheet(localStorage, page.id);
      setNotice('');
      setThrown(page);
      setTimeout(() => setThrown((now) => (now === page ? null : now)), 10_000);
    }
    dirty.current = false;
    // Remember that the machine now holds a blank page.
    saveSheet(localStorage, next);
    change(next, keeps ? 'kept' : 'thrown');
  };

  const takeBack = () => {
    if (!thrown) return;
    if (!saveSheet(localStorage, { ...thrown, kept: true })) return say('This page could not be saved in the browser.');
    // The page in the machine is still the current one.
    saveSheet(localStorage, snapshot());
    setThrown(null);
    say('Kept in the drawer.');
    refocus();
  };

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
      data-paper={settings.paper}
      data-light={lamp ? 'lamp' : 'day'}
      data-keys={settings.keys ? 'shown' : 'hidden'}
      data-flat={flat || undefined}
      data-opening={opening || undefined}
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

      <canvas className="near" ref={near} hidden aria-hidden="true" />

      <nav className="controls" aria-label="Page">
        <button popoverTarget="drawer">Drawer</button>
        <button onClick={newSheet}>New sheet</button>
        <span className="gap" />
        <button popoverTarget="letter">Send</button>
        <button onClick={saveFile}>Save file</button>
        <button onClick={() => window.print()}>Print</button>
        <button popoverTarget="adjust">Adjust</button>
      </nav>

      <p className="notice" role="status">
        {notice || (thrown && (
          <>
            Page thrown away. <button onClick={takeBack}>Keep it after all</button>
          </>
        ))}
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
          change(blankSheet(), 'thrown');
        }}
      />
      <Adjust
        settings={settings}
        onChange={(patch) => {
          setSettings((now) => ({ ...now, ...patch }));
          if (!patch.paper) return;
          sound.paper();
          clearTimeout(saving.current);
          dirty.current = !saveSheet(localStorage, { ...snapshot(), paper: patch.paper });
        }}
        onTry={() => setTimeout(() => [0, 130, 290].forEach((ms, i) => setTimeout(() => press('dak'[i]), ms)))}
        onTidy={() => stage.current?.tidy()}
        onOpening={() => {
          document.getElementById('adjust')?.hidePopover();
          if (!stage.current) return;
          setOpening(true);
          void stage.current.open();
        }}
        onClosed={refocus}
      />
      <LetterPanel machine={settings.machine} page={snapshot} onSent={() => sound.bell()} onClosed={refocus} />
      <pre className="printout" ref={printout} />
    </main>
  );
}
