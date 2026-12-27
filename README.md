# Digital Daktilo

A quiet typewriter for the browser. The strike point stays where it is and the paper moves, as on the real thing.

- A 3D machine in three.js: typebars, ribbon, roller and return lever all move. Click its keys or its lever if you like. The text on the sheet is real, selectable text.
- The desk sets itself up when you arrive: light, machine, tea, paper. Any key or click finishes it at once; Adjust can turn it off or play it again.
- Turkish F keyboard on screen. Type on whatever keyboard you have; the matching key goes down and stays down until you let go.
- Recorded sound, with a random but human velocity: harder strikes are louder, brighter and swing faster; little fingers and fast passages are softer; no recording repeats within the last few strikes.
- A bell before the margin, and optional rain at the window.
- Nothing can be erased. Backspace moves the carriage back one space; typing there prints on top of what was written.
- Pinch, or hold Ctrl and scroll, to move the camera closer or further back. "Lean back" shows the whole desk; "Sit closer", or the next letter you type, brings you back to where you write.
- Drag the machine or the tea anywhere on the desk. Click the tea for a sip, and an empty glass to refill it.
- Scroll to read back; the next key returns the paper to where you were. To write on an earlier line, turn the knob beside the roller, use the arrow keys or click the line.
- Nothing can be copied or pasted. Every word on the page is typed there.
- Three colour sets for the machine and four papers, under Adjust. Each paper comes with a short tip on when to use it. A sheet keeps its paper.
- A new sheet is wound in while the finished one leaves for the drawer. Turn off "Keep finished pages in the drawer" in Adjust and it is crumpled up and thrown away instead, with ten seconds to change your mind.
- Pages save as you type, in this browser only. Print them, send them or save them as Markdown.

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
- Ink is permanent: no delete, no undo, no cutting, and no squeezing words in between others. Bare paper between words can still be typed on.
- The bell rings before the margin. By default the machine then returns for you; "At the end of a line" in Adjust makes it lock instead.

## Sending letters

"Send" turns the page into an HTML email on one of three papers. Without any setup you can copy it and paste it into your mail app.

To send directly, copy `.env.example` to `.env.local` and add a [Resend](https://resend.com) key. Until you verify a domain there,
Resend only delivers to your own address.

A deployed site keeps sending switched off until you set `LETTER_PASSCODE`, or `LETTER_PUBLIC=true` to let anyone send.
The built-in limit of 8 letters an hour per visitor lives in memory, so it resets with the server and is not shared between
serverless instances. Put a real rate limit in front before making it public: mail sent here carries your domain's reputation.

## Papers

Research on writing paper itself is thin, so the tips lean on nearby studies and say so:

| Paper | For | Based on |
| --- | --- | --- |
| Cream laid | long sessions | [Rello and Bigham, 2017](https://doi.org/10.1145/3132525.3132546): 341 readers read faster on warm screen backgrounds than on cool ones |
| White bond | revising | [Piepenbrock, Mayr and Buchner, 2014](https://doi.org/10.1080/00140139.2014.948496): better proofreading with dark text on a bright screen than the reverse |
| Kraft | first drafts | [Wu and others, 2017](https://ideas.repec.org/a/oup/jconrs/v44y2017i3p651-672..html): people hold back from using things that look too beautiful. Not about writing, so a hunch here |
| Blue onionskin | short letters | [Kumar and Epley, 2018](https://news.utexas.edu/2018/08/28/showing-gratitude-improves-well-being): writers underestimate how glad a thank-you letter makes its reader |

Left out on purpose: "blue makes you creative, red makes you careful". A larger
[replication](https://doi.org/10.3758/s13423-013-0548-3) of one of the original experiments found no such effect.

## Sound credit

`public/sounds/erika-5.flac` is cut from [WWS Typewriter](https://commons.wikimedia.org/wiki/File:WWS_Typewriter.ogg),
an Erika 5 (1940) recorded by Konrad Gutkowski for Work With Sounds, licensed
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: split into single strikes, level-matched and filtered.
`scripts/cut-sounds.py` rebuilds it from the original.

`public/sounds/tea.flac` is cut by `scripts/cut-tea.py` from Freesound recordings, all CC0:
[613616](https://freesound.org/s/613616/) and [641192](https://freesound.org/s/641192/) by RyanKingArt, and
[320139](https://freesound.org/s/320139/) by OwlStorm.
