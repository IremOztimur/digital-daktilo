# Digital Daktilo

A quiet typewriter for the browser. The strike point stays where it is and the paper moves, as on the real thing.

- A 3D machine in three.js: typebars, ribbon, roller and return lever all move. Click its keys or its lever if you like. The text on the sheet is real, selectable text.
- Turkish F keyboard on screen. Type on whatever keyboard you have; the matching key goes down and stays down until you let go.
- Recorded sound, with a random but human velocity: harder strikes are louder, brighter and swing faster; little fingers and fast passages are softer; no recording repeats within the last few strikes.
- A bell before the margin, and optional rain at the window.
- Backspace erases, or types x over the letter if you prefer to live with your mistakes.
- Pages save as you type, in this browser only. Copy, print or save them as Markdown.

```bash
npm install
npm run dev
npm test
```

## Sound credit

`public/sounds/erika-5.flac` is cut from [WWS Typewriter](https://commons.wikimedia.org/wiki/File:WWS_Typewriter.ogg),
an Erika 5 (1940) recorded by Konrad Gutkowski for Work With Sounds, licensed
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: split into single strikes, level-matched and filtered.
`scripts/cut-sounds.py` rebuilds it from the original.
