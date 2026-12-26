/*
 * Papers, and what each is good for. Research on paper itself is thin, so every tip says what
 * was actually measured and leaves the step from there to the page visible.
 */

export type PaperId = 'cream' | 'white' | 'kraft' | 'onionskin';

export interface Paper {
  name: string;
  use: string;
  tip: string;
  source: { label: string; url: string };
  /** The sheet itself, before any light falls on it. */
  tint: [r: number, g: number, b: number];
}

export const PAPERS: Record<PaperId, Paper> = {
  cream: {
    name: 'Cream laid',
    use: 'long sessions',
    tip: 'Stay a while on this one. In a screen study with 341 readers, warm backgrounds (peach, orange, yellow) were read faster than blue or green ones.',
    source: { label: 'Rello and Bigham, 2017', url: 'https://doi.org/10.1145/3132525.3132546' },
    tint: [243, 226, 196],
  },
  white: {
    name: 'White bond',
    use: 'revising',
    tip: 'Move here to check a page. People proofread better with dark text on a bright screen than the reverse; their pupils were smaller, which sharpens detail.',
    source: { label: 'Piepenbrock, Mayr and Buchner, 2014', url: 'https://doi.org/10.1080/00140139.2014.948496' },
    tint: [249, 249, 246],
  },
  kraft: {
    name: 'Kraft',
    use: 'first drafts',
    tip: 'Nothing here to spoil. Six studies found that people hold back from using things that look too beautiful. They tested everyday goods, not writing, so take it as a hunch.',
    source: { label: 'Wu and others, 2017', url: 'https://ideas.repec.org/a/oup/jconrs/v44y2017i3p651-672..html' },
    tint: [211, 178, 134],
  },
  onionskin: {
    name: 'Blue onionskin',
    use: 'short letters',
    tip: 'Send the thank-you. Writers underestimate how glad it makes the reader and overestimate how awkward it feels. Keep it short: cool backgrounds were read more slowly.',
    source: { label: 'Kumar and Epley, 2018', url: 'https://news.utexas.edu/2018/08/28/showing-gratitude-improves-well-being' },
    tint: [222, 232, 241],
  },
};

export const isPaper = (id: unknown): id is PaperId => typeof id === 'string' && Object.hasOwn(PAPERS, id);

/** One tile of the sheet, which repeats. */
export function drawPaper(g: CanvasRenderingContext2D, w: number, h: number, id: PaperId) {
  const [r, gr, b] = PAPERS[id].tint;
  const rough = { cream: 9, white: 4, kraft: 20, onionskin: 6 }[id];
  const image = g.createImageData(w, h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      let v = (Math.random() - 0.5) * rough;
      // Laid paper keeps the marks of the wire mould: close lines across, a few chains down.
      if (id === 'cream') v += Math.sin((y / h) * Math.PI * 2 * 64) * 3 - (x % (w / 4) < 2 ? 6 : 0);
      // Onionskin cockles as it dries.
      if (id === 'onionskin') {
        const [u, t] = [(x / w) * Math.PI * 2, (y / h) * Math.PI * 2];
        v += 4 * Math.sin(3 * u + 2 * Math.sin(2 * t)) * Math.sin(4 * t + 1.5 * Math.sin(3 * u));
      }
      image.data.set([r + v, gr + v, b + v, 255], i);
    }
  }
  g.putImageData(image, 0, 0);
  const fibres = { cream: 160, white: 40, kraft: 1500, onionskin: 60 }[id];
  for (let i = 0; i < fibres; i++) {
    const pale = id === 'kraft' && Math.random() < 0.4;
    g.strokeStyle = pale ? `rgba(245,222,185,${Math.random() * 0.3})` : `rgba(105,75,42,${Math.random() * (id === 'kraft' ? 0.26 : 0.12)})`;
    const [x, y, a] = [Math.random() * w, Math.random() * h, Math.random() * Math.PI];
    const length = 4 + Math.random() * 9;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * length, y + Math.sin(a) * length);
    g.stroke();
  }
}
