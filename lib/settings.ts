import { isPaper, type PaperId } from './papers.ts';
import type { MachineId } from './sound.ts';

export interface Settings {
  machine: MachineId;
  /** What the next sheet will be. A sheet already started keeps its own. */
  paper: PaperId;
  /** How close you sit to write; 1 fills the window comfortably. Leaning back is never kept. */
  size: number;
  volume: number;
  carriage: 'moves' | 'still';
  margin: 'returns' | 'locks';
  keys: boolean;
  light: 'clock' | 'day' | 'lamp';
  rain: boolean;
  /** Watch the desk being set up on every visit. */
  opening: boolean;
  /** A finished page goes to the drawer. Otherwise a new sheet throws it away. */
  keep: boolean;
}

const KEY = 'daktilo.settings';
/** The distances one can write at. */
export const SEAT = { min: 0.85, max: 1.5 };

export function loadSettings(): Settings {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const defaults: Settings = {
    machine: 'pistachio',
    paper: 'cream',
    size: 1,
    volume: 0.5,
    carriage: calm ? 'still' : 'moves',
    margin: 'returns',
    keys: true,
    light: 'clock',
    rain: false,
    opening: true,
    keep: true,
  };
  try {
    const kept = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    if (!isPaper(kept.paper)) kept.paper = defaults.paper;
    if (!(kept.size >= SEAT.min && kept.size <= SEAT.max)) kept.size = defaults.size;
    return kept;
  } catch {
    return defaults;
  }
}

export function storeSettings(settings: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Preferences are not worth interrupting anyone for.
  }
}

/** Where things were left on the desk. The machine is kept as a share of the window, so it fits any screen. */
export interface Desk {
  machine: { x: number; y: number };
  tea: { x: number; z: number } | null;
}

export const TIDY: Desk = { machine: { x: 0, y: 0 }, tea: null };
const DESK = 'daktilo.desk';

export function loadDesk(): Desk {
  try {
    const { machine, tea } = JSON.parse(localStorage.getItem(DESK) ?? '{}');
    const ok = (...n: unknown[]) => n.every(Number.isFinite);
    return {
      machine: machine && ok(machine.x, machine.y) ? { x: machine.x, y: machine.y } : TIDY.machine,
      tea: tea && ok(tea.x, tea.z) ? { x: tea.x, z: tea.z } : null,
    };
  } catch {
    return TIDY;
  }
}

export function storeDesk(desk: Desk) {
  try {
    localStorage.setItem(DESK, JSON.stringify(desk));
  } catch {
    // It will simply be tidy next time.
  }
}
