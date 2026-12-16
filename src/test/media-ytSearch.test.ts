import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseSearchPage } from '../media/ytSearch';

const page = (data: unknown) => `<html><script>var ytInitialData = ${JSON.stringify(data)};</script></html>`;

test('youtube search: reads videos (title, length, channel, live), skips odd ids and repeats', () => {
  const v = (id: string, extra: object = {}) => ({
    videoRenderer: { videoId: id, title: { runs: [{ text: 'Song ' + id }] }, lengthText: { simpleText: '3:21' }, ownerText: { runs: [{ text: 'Chan' }] }, ...extra },
  });
  const data = {
    contents: {
      a: { itemSectionRenderer: { contents: [v('aaaaaaaaaaa'), v('bbbbbbbbbbb', { lengthText: undefined, badges: [{ metadataBadgeRenderer: { label: 'LIVE' } }] })] } },
      b: [v('aaaaaaaaaaa'), v('bad id'), { adSlotRenderer: {} }],
    },
  };
  const list = parseSearchPage(page(data));
  assert.deepEqual(list, [
    { id: 'aaaaaaaaaaa', title: 'Song aaaaaaaaaaa', length: '3:21', channel: 'Chan', live: false },
    { id: 'bbbbbbbbbbb', title: 'Song bbbbbbbbbbb', length: '', channel: 'Chan', live: true },
  ]);
});

test('youtube search: a changed or broken page gives an empty list, not an error', () => {
  assert.deepEqual(parseSearchPage('<html>nothing here</html>'), []);
  assert.deepEqual(parseSearchPage('<script>var ytInitialData = {broken;</script>'), []);
});
