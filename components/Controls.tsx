import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { PAPERS, type PaperId } from '@/lib/papers';
import { SEAT, type Settings } from '@/lib/settings';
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

const TABS = ['Look', 'Desk', 'Writing', 'Sound'] as const;

function Card({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <h3>{title}</h3>
      {children}
      {note && <p className="note">{note}</p>}
    </section>
  );
}

interface PickProps<T extends string> {
  name: string;
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onPick(value: T): void;
}

/** A few short choices side by side. */
function Pick<T extends string>({ name, label, value, options, onPick }: PickProps<T>) {
  return (
    <div className="segments" role="radiogroup" aria-label={label}>
      {options.map(([id, text]) => (
        <label key={id}>
          <input type="radio" name={name} checked={value === id} onChange={() => onPick(id)} />
          <span>{text}</span>
        </label>
      ))}
    </div>
  );
}

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange(on: boolean): void }) {
  return (
    <label className="switch">
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function Adjust({ settings, onChange, onTry, onTidy, onOpening, onClosed }: AdjustProps) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Look');
  const paper = PAPERS[settings.paper];

  const turn = (e: KeyboardEvent<HTMLButtonElement>) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + by + TABS.length) % TABS.length];
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  return (
    <aside
      id="adjust"
      popover="auto"
      className="panel panel-right adjust"
      aria-label="Adjust"
      onToggle={(e) => e.newState === 'closed' && onClosed()}
    >
      <header>
        <h2>Adjust</h2>
        <button className="close" popoverTarget="adjust" popoverTargetAction="hide">
          Close
        </button>
      </header>
      <div className="tabs" role="tablist" aria-label="Kinds of settings">
        {TABS.map((name) => (
          <button
            key={name}
            id={`tab-${name}`}
            role="tab"
            aria-selected={tab === name}
            aria-controls="adjust-cards"
            tabIndex={tab === name ? 0 : -1}
            onClick={() => setTab(name)}
            onKeyDown={turn}
          >
            {name}
          </button>
        ))}
      </div>

      <div className="cards" id="adjust-cards" role="tabpanel" aria-labelledby={`tab-${tab}`} key={tab}>
        {tab === 'Look' && (
          <>
            <Card title="Colour set">
              <div className="tiles tiles-3" role="radiogroup" aria-label="Colour set">
                {MACHINES.map(({ id, name, note }) => (
                  <label key={id} className="tile" data-machine={id}>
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
                    <b>{name}</b>
                    <small>{note}</small>
                  </label>
                ))}
              </div>
            </Card>
            <Card title="Light">
              <Pick
                name="light"
                label="Light"
                value={settings.light}
                options={[['clock', 'By the clock'], ['day', 'Day'], ['lamp', 'Lamp']]}
                onPick={(light) => onChange({ light })}
              />
            </Card>
            <Card
              title="Paper"
              note={
                <span aria-live="polite">
                  {paper.tip}{' '}
                  <a href={paper.source.url} target="_blank" rel="noreferrer">
                    {paper.source.label}
                  </a>
                </span>
              }
            >
              <div className="tiles" role="radiogroup" aria-label="Paper">
                {(Object.keys(PAPERS) as PaperId[]).map((id) => (
                  <label key={id} className="tile" data-paper={id}>
                    <input type="radio" name="paper" checked={settings.paper === id} onChange={() => onChange({ paper: id })} />
                    <span className="paper-chip" />
                    <b>{PAPERS[id].name}</b>
                    <small>{PAPERS[id].use}</small>
                  </label>
                ))}
              </div>
            </Card>
          </>
        )}

        {tab === 'Desk' && (
          <>
            <Card title="How close you sit" note="You can also pinch, or hold Ctrl and scroll.">
              <input
                type="range"
                aria-label="How close you sit"
                min={SEAT.min}
                max={SEAT.max}
                step="0.01"
                value={settings.size}
                onChange={(e) => onChange({ size: Number(e.target.value) })}
              />
              <div className="ends" aria-hidden="true">
                <span>Further back</span>
                <span>Closer</span>
              </div>
            </Card>
            <Card title="Things on the desk" note="Drag the machine or the tea to move it. Click the tea to take a sip.">
              <button className="action" onClick={onTidy}>
                Put everything back
              </button>
            </Card>
            <Card title="Arriving">
              <Switch label="Set up the desk when I arrive" checked={settings.opening} onChange={(opening) => onChange({ opening })} />
              <button className="action" onClick={onOpening}>
                Set it up now
              </button>
            </Card>
          </>
        )}

        {tab === 'Writing' && (
          <>
            <Card
              title="Finished pages"
              note={
                settings.keep
                  ? 'New sheet puts the page away in the drawer.'
                  : 'New sheet throws the page away. You have ten seconds to take it back. Pages already in the drawer stay there.'
              }
            >
              <Switch label="Keep them in the drawer" checked={settings.keep} onChange={(keep) => onChange({ keep })} />
            </Card>
            <Card
              title="At the end of a line"
              note={settings.margin === 'returns' ? 'The bell rings, then the machine goes to the next line for you.' : 'The bell rings, then the keys lock until you press Enter.'}
            >
              <Pick
                name="margin"
                label="At the end of a line"
                value={settings.margin}
                options={[['returns', 'Returns for you'], ['locks', 'Locks']]}
                onPick={(margin) => onChange({ margin })}
              />
            </Card>
            <Card title="Carriage">
              <Pick
                name="carriage"
                label="Carriage"
                value={settings.carriage}
                options={[['moves', 'Moves as you type'], ['still', 'Stays still']]}
                onPick={(carriage) => onChange({ carriage })}
              />
            </Card>
            <Card title="Keyboard" note="To go back up the page, turn the knob beside the roller or use the arrow keys.">
              <Switch label="Show the keyboard" checked={settings.keys} onChange={(keys) => onChange({ keys })} />
            </Card>
          </>
        )}

        {tab === 'Sound' && (
          <>
            <Card title="Keys">
              <input
                type="range"
                aria-label="Key sound"
                min="0"
                max="1"
                step="0.05"
                value={settings.volume}
                onChange={(e) => onChange({ volume: Number(e.target.value) })}
                onPointerUp={onTry}
                onKeyUp={onTry}
              />
              <div className="ends" aria-hidden="true">
                <span>Silent</span>
                <span>Loud</span>
              </div>
            </Card>
            <Card title="Around you">
              <Switch label="Rain at the window" checked={settings.rain} onChange={(rain) => onChange({ rain })} />
            </Card>
            <Card title="What you are hearing">
              <p className="note">
                An Erika 5 from 1940,{' '}
                <a href="https://commons.wikimedia.org/wiki/File:WWS_Typewriter.ogg" target="_blank" rel="noreferrer">
                  recorded
                </a>{' '}
                by Konrad Gutkowski for Work With Sounds (
                <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
                  CC BY 4.0
                </a>
                ), cut and filtered. The tea is drunk by RyanKingArt and OwlStorm on Freesound (CC0).
              </p>
            </Card>
          </>
        )}
      </div>
    </aside>
  );
}
