# Digital Daktilo

A quiet typewriter for the browser. The strike point stays where it is and the paper moves, as on the real thing.

- A 3D machine in three.js: typebars, ribbon, roller and return lever all move. Click its keys or its lever if you like. The text on the sheet is real, selectable text.
- Turkish F keyboard on screen. Type on whatever keyboard you have; the matching key goes down and stays down until you let go.
- Recorded sound, with a random but human velocity: harder strikes are louder, brighter and swing faster; little fingers and fast passages are softer; no recording repeats within the last few strikes.
- A bell before the margin, and optional rain at the window.
- Nothing can be erased. Backspace moves the carriage back one space; typing there prints on top of what was written.
- Drag the machine or the tea anywhere on the desk. Click the tea for a sip, and an empty glass to refill it.
- Pages save as you type, in this browser only. Copy, print or save them as Markdown.

```bash
npm install
npm run dev
npm test
```

## How it follows the real machine

- The type lands first; the carriage slips a little with it and moves the rest of the space when the key comes up.
- The space bar trips the same escapement, with no typebar and no ribbon.
- A held key prints once. Shift moves the type basket.
- Enter pulls the lever: the roller turns one line, then the carriage is dragged back to its stop.
- Ink is permanent: no delete, no undo, no cutting, and no squeezing words in between others. Bare paper between words can still be typed on. Pasted text always goes at the end.
- The bell rings before the margin. By default the machine then returns for you; "At the end of a line" in Adjust makes it lock instead.

## Sending letters

"Send" turns the page into an HTML email on one of three papers. Without any setup you can copy it and paste it into your mail app.

To send directly, copy `.env.example` to `.env.local` and add a [Resend](https://resend.com) key. Until you verify a domain there,
Resend only delivers to your own address.

A deployed site keeps sending switched off until you set `LETTER_PASSCODE`, or `LETTER_PUBLIC=true` to let anyone send.
The built-in limit of 8 letters an hour per visitor lives in memory, so it resets with the server and is not shared between
serverless instances. Put a real rate limit in front before making it public: mail sent here carries your domain's reputation.

## Sound credit

`public/sounds/erika-5.flac` is cut from [WWS Typewriter](https://commons.wikimedia.org/wiki/File:WWS_Typewriter.ogg),
an Erika 5 (1940) recorded by Konrad Gutkowski for Work With Sounds, licensed
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: split into single strikes, level-matched and filtered.
`scripts/cut-sounds.py` rebuilds it from the original.
