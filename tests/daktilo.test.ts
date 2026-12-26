import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KEY_ROWS, keyFor } from '../lib/keys.ts';
import { describeStrike, VOICES } from '../lib/sound.ts';
import { blankSheet, fileName, lastSheet, listSheets, saveSheet, sheetTitle, toMarkdown } from '../lib/sheets.ts';

const mean = (n: number, f: () => number) => Array.from({ length: n }, f).reduce((a, b) => a + b) / n;

test('the same key never sounds identical twice', () => {
  const heard = new Set(
    Array.from({ length: 200 }, () => JSON.stringify(describeStrike('a', VOICES.pistachio, 200))),
  );
  assert.equal(heard.size, 200);
});

test('strikes vary within a gentle range', () => {
  for (let i = 0; i < 2000; i++) {
    const s = describeStrike('k', VOICES.brick, 500, Math.random());
    assert.ok(s.level > 0.4 && s.level < 1.2, `level ${s.level}`);
    assert.ok(Math.abs(s.thumpHz / VOICES.brick.thumpHz - 1) < 0.2);
    assert.ok(Math.abs(s.pan) <= 0.34);
  }
});

test('fast typing is quieter than slow typing', () => {
  const fast = mean(500, () => describeStrike('e', VOICES.pistachio, 60).level);
  const slow = mean(500, () => describeStrike('e', VOICES.pistachio, 600).level);
  assert.ok(fast < slow * 0.65);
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

test('a full browser store is reported, not thrown', () => {
  const store = { ...memoryStore(), length: 0, setItem: () => { throw new Error('quota'); } };
  assert.equal(saveSheet(store, { ...blankSheet(), text: 'x' }), false);
});

test('titles, file names and strikethrough', () => {
  assert.equal(sheetTitle('\n\n# Bir gün\nmetin'), 'Bir gün');
  assert.equal(fileName('Ne zaman? a/b'), 'Ne-zaman-a-b.md');
  assert.equal(toMarkdown({ text: 'one two three', struck: [[3, 7]] }), 'one ~~two~~ three');
});
