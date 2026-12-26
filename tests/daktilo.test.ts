import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KEY_ROWS, keyFor } from '../lib/keys.ts';
import { SAMPLES } from '../lib/samples.ts';
import { describeStrike, pickTake, VOICES } from '../lib/sound.ts';
import { blankSheet, fileName, lastSheet, listSheets, saveSheet, sheetTitle, toMarkdown } from '../lib/sheets.ts';

const mean = (n: number, f: () => number) => Array.from({ length: n }, f).reduce((a, b) => a + b) / n;

test('the same key never sounds identical twice', () => {
  const heard = new Set(
    Array.from({ length: 200 }, () => JSON.stringify(describeStrike('a', VOICES.pistachio, 200))),
  );
  assert.equal(heard.size, 200);
});

test('velocity is random but human: spread out, centred, never silent', () => {
  const v = Array.from({ length: 4000 }, () => describeStrike('k', VOICES.brick, 200).velocity);
  const avg = v.reduce((a, b) => a + b) / v.length;
  const deviation = Math.sqrt(v.reduce((a, b) => a + (b - avg) ** 2, 0) / v.length);
  assert.ok(avg > 0.35 && avg < 0.7, `mean ${avg}`);
  assert.ok(deviation > 0.07 && deviation < 0.2, `deviation ${deviation}`);
  assert.ok(Math.min(...v) >= 0.1 && Math.max(...v) <= 1);
});

test('a harder strike is louder and brighter', () => {
  const s = Array.from({ length: 200 }, () => describeStrike('k', VOICES.pistachio, 200)).sort((a, b) => a.velocity - b.velocity);
  assert.ok(s[199].gain > s[0].gain && s[199].cutoff > s[0].cutoff);
});

test('little fingers hit more softly than forefingers', () => {
  const edge = mean(800, () => describeStrike('f', VOICES.pistachio, 200).velocity);
  const middle = mean(800, () => describeStrike('d', VOICES.pistachio, 200).velocity);
  assert.ok(edge < middle);
});

test('no recording comes round again within the last few strikes', () => {
  const recent: number[] = [];
  const takes = Array.from({ length: 500 }, () => pickTake(SAMPLES.down.length, recent));
  takes.forEach((take, i) => assert.ok(!takes.slice(Math.max(0, i - 8), i).includes(take)));
  assert.equal(new Set(takes).size, SAMPLES.down.length);
});

test('fast typing is quieter than slow typing', () => {
  const fast = mean(500, () => describeStrike('e', VOICES.pistachio, 60).gain);
  const slow = mean(500, () => describeStrike('e', VOICES.pistachio, 600).gain);
  assert.ok(fast < slow * 0.85);
});

test('every key is on the machine, including Turkish capitals', () => {
  assert.equal(keyFor('İ'), 'i');
  assert.equal(keyFor('I'), 'ı');
  assert.equal(keyFor('Ş'), 'ş');
  assert.equal(keyFor('?'), '/');
  assert.equal(keyFor('\n'), ' ');
  assert.ok(KEY_ROWS.flat().includes(keyFor('€')));
});

function memoryStore() {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

test('sheets survive a round trip, blank ones are not kept', () => {
  const store = memoryStore();
  const sheet = { ...blankSheet(), text: 'Sevgili günlük', struck: [[0, 7]] as [number, number][] };
  assert.ok(saveSheet(store, sheet));
  assert.deepEqual(lastSheet(store), sheet);
  assert.equal(listSheets(store).length, 1);
  saveSheet(store, { ...sheet, text: '  \n' });
  assert.equal(listSheets(store).length, 0);
});

test('a page put away stays marked as kept, and a blank one can be the current page', () => {
  const store = memoryStore();
  const kept = { ...blankSheet(), text: 'letter', kept: true as const };
  const next = blankSheet();
  saveSheet(store, kept);
  assert.equal(listSheets(store)[0].kept, true);
  saveSheet(store, next);
  assert.equal(lastSheet(store).text, '');
  assert.equal(listSheets(store).length, 1);
});

test('a full browser store is reported, not thrown', () => {
  const store = { ...memoryStore(), length: 0, setItem: () => { throw new Error('quota'); } };
  assert.equal(saveSheet(store, { ...blankSheet(), text: 'x' }), false);
});

test('titles, file names and strikethrough', () => {
  assert.equal(sheetTitle('\n\n# Bir gün\nmetin'), 'Bir gün');
  assert.equal(fileName('Ne zaman? a/b'), 'Ne-zaman-a-b.md');
  assert.equal(toMarkdown({ text: 'one two three', struck: [[3, 7]] }), 'one ~~two~~ three');
});
