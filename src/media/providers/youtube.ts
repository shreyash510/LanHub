import { MediaItem, MediaProvider } from './types';

const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
]);

/** Parses "90", "90s", "1m30s", "1h2m3s" into seconds. */
function parseTime(t: string | null): number | undefined {
  if (!t) {
    return undefined;
  }
  if (/^\d+$/.test(t)) {
    return Number(t);
  }
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
  if (!m || (!m[1] && !m[2] && !m[3])) {
    return undefined;
  }
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

function extractId(u: URL): string | undefined {
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    return parts[0];
  }
  if (u.pathname === '/watch') {
    return u.searchParams.get('v') ?? undefined;
  }
  if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) {
    return parts[1];
  }
  return undefined;
}

export const youtubeProvider: MediaProvider = {
  id: 'youtube',
  label: 'YouTube',
  needsDrm: false,

  parse(input: string): MediaItem | undefined {
    const raw = input.trim();
    // Allow pasting a bare video id.
    if (ID_RE.test(raw)) {
      return { providerId: 'youtube', id: raw, sourceUrl: raw };
    }

    let u: URL;
    try {
      u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {
      return undefined;
    }
    if (!HOSTS.has(u.hostname.toLowerCase())) {
      return undefined;
    }

    const id = extractId(u);
    if (!id || !ID_RE.test(id)) {
      return undefined;
    }
    const startSeconds = parseTime(u.searchParams.get('t') ?? u.searchParams.get('start'));
    return { providerId: 'youtube', id, sourceUrl: raw, ...(startSeconds ? { startSeconds } : {}) };
  },

  getEmbedUrl(item: MediaItem): string {
    const params = new URLSearchParams({ autoplay: '1', enablejsapi: '1' });
    if (item.startSeconds) {
      params.set('start', String(item.startSeconds));
    }
    return `https://www.youtube.com/embed/${item.id}?${params}`;
  },

  getWatchUrl(item: MediaItem): string {
    return `https://www.youtube.com/watch?v=${item.id}`;
  },

  getThumbnail(item: MediaItem): string {
    return `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`;
  },

  async fetchTitle(item: MediaItem): Promise<string | undefined> {
    const watch = `https://www.youtube.com/watch?v=${item.id}`;
    try {
      const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        return undefined;
      }
      const data = (await res.json()) as { title?: unknown };
      return typeof data.title === 'string' ? data.title : undefined;
    } catch {
      return undefined;
    }
  },
};
