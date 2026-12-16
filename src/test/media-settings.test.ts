import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, normalizeSettings } from '../media/settings';

test('normalizeSettings clamps and defaults', () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings({ transparency: 35, darkness: 50, alwaysOnTop: false, youtubeCompact: false, youtubeVideosIn: 'card' }), {
    transparency: 35,
    darkness: 50,
    alwaysOnTop: false,
    youtubeCompact: false,
    youtubeVideosIn: 'card',
  });
  assert.deepEqual(normalizeSettings({ transparency: 500, darkness: -3, alwaysOnTop: 'yes', youtubeVideosIn: 'tv' }), {
    transparency: 95,
    darkness: 0,
    alwaysOnTop: true,
    youtubeCompact: true,
    youtubeVideosIn: 'window',
  });
  assert.equal(normalizeSettings({ transparency: 'abc' }).transparency, 0);
  assert.equal(normalizeSettings({ darkness: 12.6 }).darkness, 13);
});
