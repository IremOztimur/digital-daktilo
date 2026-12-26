import { useState } from 'react';
import { PAPERS, type PaperId } from '@/lib/papers';
import type { Settings } from '@/lib/settings';
import { listSheets, removeSheet, sheetTitle, type Sheet } from '@/lib/sheets';
import type { MachineId } from '@/lib/sound';

interface DrawerProps {
  currentId: string;
  onBeforeOpen(): void;
  onPick(sheet: Sheet): void;
  onRemoved(id: string): void;
  onClosed(): void;
}

export function Drawer({ currentId, onBeforeOpen, onPick, onRemoved, onClosed }: DrawerProps) {
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
    <aside
      id="drawer"
      popover="auto"
      className="panel panel-left"
      aria-label="Drawer"
      onToggle={(e) => {
        if (e.newState === 'open') {
          onBeforeOpen();
          setConfirming(null);
          setSheets(listSheets(localStorage));
        } else onClosed();
      }}
    >
      <h2>Drawer</h2>
      {sheets.length === 0 && <p>Nothing here yet. Pages you type are kept in this browser as you go.</p>}
      <ul className="sheets">
        {sheets.map((sheet) => (
          <li key={sheet.id}>
            <button
              className="sheet"
              popoverTarget="drawer"
              popoverTargetAction="hide"
              aria-current={sheet.id === currentId || undefined}
              onClick={() => onPick(sheet)}
            >
              <span className="sheet-title">{sheetTitle(sheet.text)}</span>
              <span className="sheet-note">
                {new Date(sheet.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}
                {sheet.id === currentId && ', in the machine'}
              </span>
            </button>
            <button
              className="discard"
              aria-label={`${confirming === sheet.id ? 'Delete for good' : 'Delete'}: ${sheetTitle(sheet.text)}`}
              onClick={() => {
                if (confirming !== sheet.id) return setConfirming(sheet.id);
                removeSheet(localStorage, sheet.id);
                setSheets((all) => all.filter((s) => s.id !== sheet.id));
                setConfirming(null);
                onRemoved(sheet.id);
              }}
            >
              {confirming === sheet.id ? 'Delete for good' : 'Delete'}
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}

const MACHINES: { id: MachineId; name: string; note: string }[] = [
  { id: 'pistachio', name: 'Pistachio', note: 'soft and round' },
  { id: 'brick', name: 'Brick', note: 'light and crisp' },
  { id: 'midnight', name: 'Midnight', note: 'low and muffled' },
];

interface AdjustProps {
  settings: Settings;
  onChange(patch: Partial<Settings>): void;
  onTry(): void;
  onTidy(): void;
  onOpening(): void;
  onClosed(): void;
}

export function Adjust({ settings, onChange, onTry, onTidy, onOpening, onClosed }: AdjustProps) {
  function choice<K extends 'carriage' | 'margin' | 'light'>(
    name: K,
    legend: string,
    options: [Settings[K], string][],
  ) {
    return (
      <fieldset>
        <legend>{legend}</legend>
        <div className="choices">
          {options.map(([value, label]) => (
            <label key={value} className="choice">
              <input
                type="radio"
                name={name}
                checked={settings[name] === value}
                onChange={() => onChange({ [name]: value })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }

  const paper = PAPERS[settings.paper];

  return (
    <aside
      id="adjust"
      popover="auto"
      className="panel panel-right"
      aria-label="Adjust"
      onToggle={(e) => e.newState === 'closed' && onClosed()}
    >
      <h2>Adjust</h2>
      <fieldset>
        <legend>Colour set</legend>
        {MACHINES.map(({ id, name, note }) => (
          <label key={id} className="machine-choice" data-machine={id}>
            <input
              type="radio"
              name="machine"
              checked={settings.machine === id}
              onChange={() => {
                onChange({ machine: id });
                onTry();
              }}
            />
            <span className="swatch">
              <i />
              <i />
              <i />
            </span>
            <span>
              {name} <small>{note}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Paper</legend>
        {(Object.keys(PAPERS) as PaperId[]).map((id) => (
          <label key={id} className="machine-choice" data-paper={id}>
            <input type="radio" name="paper" checked={settings.paper === id} onChange={() => onChange({ paper: id })} />
            <span className="paper-chip" />
            <span>
              {PAPERS[id].name} <small>{PAPERS[id].use}</small>
            </span>
          </label>
        ))}
        <p className="paper-tip" aria-live="polite">
          {paper.tip}{' '}
          <a href={paper.source.url} target="_blank" rel="noreferrer">
            {paper.source.label}
          </a>
        </p>
      </fieldset>
      <label className="volume">
        <span>How close you sit</span>
        <input
          type="range"
          min="0.45"
          max="1.5"
          step="0.01"
          value={settings.size}
          onChange={(e) => onChange({ size: Number(e.target.value) })}
        />
      </label>
      <div className="desk">
        <label className="switch">
          <input type="checkbox" checked={settings.keep} onChange={(e) => onChange({ keep: e.target.checked })} />
          <span>Keep finished pages in the drawer</span>
        </label>
        <p>
          <small>
            {settings.keep
              ? 'New sheet puts the page away in the drawer.'
              : 'New sheet throws the page away. You have ten seconds to take it back. Pages already in the drawer stay there.'}
          </small>
        </p>
      </div>
      <div className="desk">
        <p>Pinch, or hold Ctrl and scroll, to move closer or further back. Drag the machine or the tea to move it. Click the tea to take a sip. To go back up the page, turn the knob beside the roller or use the arrow keys.</p>
        <button onClick={onTidy}>Put everything back</button>
      </div>
      <div className="desk">
        <label className="switch">
          <input type="checkbox" checked={settings.opening} onChange={(e) => onChange({ opening: e.target.checked })} />
          <span>Set up the desk when I arrive</span>
        </label>
        <button onClick={onOpening}>Set it up now</button>
      </div>
      <label className="volume">
        <span>Key sound {settings.volume === 0 && <small>silent</small>}</span>
        <input
          type="range"
          min="0"
          max="1"
          step="0.05"
          value={settings.volume}
          onChange={(e) => onChange({ volume: Number(e.target.value) })}
          onPointerUp={onTry}
          onKeyUp={onTry}
        />
      </label>
      <label className="switch">
        <input type="checkbox" checked={settings.rain} onChange={(e) => onChange({ rain: e.target.checked })} />
        <span>Rain at the window</span>
      </label>
      {choice('carriage', 'Carriage', [
        ['moves', 'Moves as you type'],
        ['still', 'Stays still'],
      ])}
      {choice('margin', 'At the end of a line', [
        ['returns', 'Returns for you'],
        ['locks', 'Rings, then locks until you press Enter'],
      ])}
      {choice('light', 'Light', [
        ['clock', 'By the clock'],
        ['day', 'Day'],
        ['lamp', 'Lamp'],
      ])}
      <label className="switch">
        <input type="checkbox" checked={settings.keys} onChange={(e) => onChange({ keys: e.target.checked })} />
        <span>Show the keyboard</span>
      </label>
      <p className="credit">
        You are hearing an Erika 5 from 1940, <a href="https://commons.wikimedia.org/wiki/File:WWS_Typewriter.ogg" target="_blank" rel="noreferrer">recorded</a> by
        Konrad Gutkowski for Work With Sounds (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>), cut and filtered. The tea is drunk by RyanKingArt and OwlStorm on Freesound (CC0).
      </p>
    </aside>
  );
}
