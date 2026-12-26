import { memo, useImperativeHandle, useRef, type Ref } from 'react';
import { KEY_ROWS, keyFor, keyPosition } from '@/lib/keys';

export interface MachineHandle {
  strike(char: string): void;
}

const BARS = Array.from({ length: 31 }, (_, i) => ((i - 15) / 15) * 68);

interface Props {
  ref: Ref<MachineHandle>;
  onKey(char: string): void;
}

/** The body, typebars and F keyboard. Decorative to assistive tech: the paper is the real input. */
export const Machine = memo(function Machine({ ref, onKey }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const hammer = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({
    strike(char) {
      const key = keyFor(char);
      const el = root.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
      el?.animate(
        [{ transform: 'none' }, { transform: 'translateY(5px)', offset: 0.3 }, { transform: 'none' }],
        { duration: 150, easing: 'ease-out' },
      );
      if (key === ' ' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const rest = keyPosition(key) * 64;
      hammer.current?.animate(
        [
          { transform: `rotate(${rest}deg) scaleY(.6)`, opacity: 0.9 },
          { transform: 'rotate(0deg) scaleY(1)', opacity: 1, offset: 0.35 },
          { transform: `rotate(${rest}deg) scaleY(.6)`, opacity: 0 },
        ],
        { duration: 130, easing: 'ease-out' },
      );
    },
  }));

  const press = (char: string) => (e: React.PointerEvent) => {
    e.preventDefault();
    onKey(char);
  };

  return (
    <div className="machine" ref={root} aria-hidden="true" onMouseDown={(e) => e.preventDefault()}>
      <div className="hood">
        <span className="spool spool-left" />
        <span className="spool spool-right" />
        <svg className="basket" viewBox="-150 -100 300 104" preserveAspectRatio="xMidYMax meet">
          <path className="basket-well" d="M-150 4 C-150 -62 -84 -100 0 -100 S150 -62 150 4 Z" />
          {BARS.map((angle) => (
            <line key={angle} className="bar" x1="0" y1="-34" x2="0" y2="-88" transform={`rotate(${angle})`} />
          ))}
          <path className="basket-lip" d="M-52 4 C-52 -20 -30 -36 0 -36 S52 -20 52 4 Z" />
        </svg>
        <span className="badge">Daktilo</span>
      </div>
      <div className="hammer" ref={hammer} />
      <div className="guide" />
      <div className="keyboard">
        {KEY_ROWS.map((row, i) => (
          <div className="key-row" key={i}>
            {row.map((char) => (
              <span className="key" data-key={char} key={char} onPointerDown={press(char)}>
                {/\p{L}/u.test(char) ? char.toLocaleUpperCase('tr') : char}
              </span>
            ))}
          </div>
        ))}
        <div className="key-row">
          <span className="key space" data-key=" " onPointerDown={press(' ')} />
        </div>
      </div>
    </div>
  );
});
