import { test } from 'node:test';
import assert from 'node:assert/strict';
import { youtubeProvider as yt } from '../media/providers/youtube';
import { resolve } from '../media/providers/registry';

const ID = 'dQw4w9WgXcQ';

test('parses common YouTube URL formats', () => {
  const urls = [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&list=abc`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `youtube.com/watch?v=${ID}`,
    ID,
  ];
  for (const u of urls) {
    assert.equal(yt.parse(u)?.id, ID, u);
  }
});

test('parses start time', () => {
  assert.equal(yt.parse(`https://youtu.be/${ID}?t=90`)?.startSeconds, 90);
  assert.equal(yt.parse(`https://www.youtube.com/watch?v=${ID}&t=1m30s`)?.startSeconds, 90);
  assert.equal(yt.parse(`https://www.youtube.com/watch?v=${ID}&t=1h0m5s`)?.startSeconds, 3605);
  assert.equal(yt.parse(`https://youtu.be/${ID}`)?.startSeconds, undefined);
});

test('rejects non-YouTube or malformed links', () => {
  for (const u of [
    'https://vimeo.com/123456',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/',
    'https://evil.com/watch?v=' + ID,
    'not a url',
    '',
  ]) {
    assert.equal(yt.parse(u), undefined, u);
  }
});

test('builds embed URL', () => {
  const item = yt.parse(`https://youtu.be/${ID}?t=30`)!;
  assert.equal(yt.getEmbedUrl(item), `https://www.youtube.com/embed/${ID}?autoplay=1&enablejsapi=1&start=30`);
});

test('registry resolves YouTube', () => {
  assert.equal(resolve(`https://youtu.be/${ID}`)?.provider.id, 'youtube');
  assert.equal(resolve('https://netflix.com/watch/123'), undefined);
});
