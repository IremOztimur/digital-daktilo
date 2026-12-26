import type { MachineId } from './sound.ts';

export interface Settings {
  machine: MachineId;
  volume: number;
  mistakes: 'lift' | 'strike';
  carriage: 'moves' | 'still';
  margin: 'returns' | 'locks';
  keys: boolean;
  light: 'clock' | 'day' | 'lamp';
  rain: boolean;
}

const KEY = 'daktilo.settings';

export function loadSettings(): Settings {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const defaults: Settings = {
    machine: 'pistachio',
    volume: 0.5,
    mistakes: 'lift',
    carriage: calm ? 'still' : 'moves',
    margin: 'returns',
    keys: true,
    light: 'clock',
    rain: false,
  };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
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
