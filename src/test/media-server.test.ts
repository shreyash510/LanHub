import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'path';
import { cardUrl, PlayerServer } from '../media/server';

const ID = 'dQw4w9WgXcQ';
const MEDIA = path.join(__dirname, '..', '..', 'media', 'player');

test('serves YouTube card page and rejects bad input', async () => {
  const server = new PlayerServer(MEDIA);
  const port = await server.start();
  try {
    const ok = await fetch(cardUrl(port, 'youtube', ID, 30));
    assert.equal(ok.status, 200);
    const html = await ok.text();
    assert.match(html, new RegExp(`const VIDEO_ID = "${ID}";`));
    assert.match(html, /const START = 30;/);
    assert.doesNotMatch(html, /__VIDEO_ID__|__START__/);

    const badStart = await (await fetch(`http://127.0.0.1:${port}/card/youtube?id=${ID}&start=alert(1)`)).text();
    assert.match(badStart, /const START = 0;/);

    const badId = await fetch(`http://127.0.0.1:${port}/card/youtube?id=%22%3E%3Cscript%3E`);
    assert.equal(badId.status, 404);

    const badProvider = await fetch(`http://127.0.0.1:${port}/card/netflix?id=${ID}`);
    assert.equal(badProvider.status, 404);

    assert.equal(await server.start(), port, 'start() is idempotent');
  } finally {
    server.dispose();
  }
});
