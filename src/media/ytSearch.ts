/**
 * YouTube search for the cmd terminal (/youtube lofi music).
 *
 * YouTube's normal search page carries its results as data ("ytInitialData"),
 * so no API key or sign-in is needed. If YouTube changes that page, this finds
 * nothing (an empty list), and playing by link still works.
 */

export interface YtVideo {
  id: string;
  title: string;
  /** "1:05:48", or "" for live streams. */
  length: string;
  channel: string;
  live: boolean;
}

/** Reads the videos out of a YouTube search page. */
export function parseSearchPage(html: string): YtVideo[] {
  const start = html.indexOf('ytInitialData = ');
  if (start < 0) return [];
  const from = start + 'ytInitialData = '.length;
  const end = html.indexOf(';</script>', from);
  if (end < 0) return [];
  let data: unknown;
  try {
    data = JSON.parse(html.slice(from, end));
  } catch {
    return [];
  }
  const out: YtVideo[] = [];
  const seen = new Set<string>();
  const text = (t: unknown): string => {
    const x = t as { simpleText?: string; runs?: { text?: string }[] } | undefined;
    return String(x?.simpleText ?? x?.runs?.map((r) => r.text ?? '').join('') ?? '');
  };
  const walk = (o: unknown, depth: number) => {
    if (!o || typeof o !== 'object' || depth > 40) return;
    const v = (o as { videoRenderer?: Record<string, unknown> }).videoRenderer;
    if (v && typeof v.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(v.videoId) && !seen.has(v.videoId)) {
      seen.add(v.videoId);
      out.push({
        id: v.videoId,
        title: text(v.title).slice(0, 200),
        length: text(v.lengthText),
        channel: text(v.ownerText).slice(0, 80),
        live: JSON.stringify(v.badges ?? []).includes('LIVE') || JSON.stringify(v.thumbnailOverlays ?? []).includes('"LIVE"'),
      });
      return;
    }
    for (const k of Object.keys(o)) walk((o as Record<string, unknown>)[k], depth + 1);
  };
  walk(data, 0);
  return out;
}

/** Searches YouTube. Throws if the network is down. */
export async function searchYouTube(query: string): Promise<YtVideo[]> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query.slice(0, 200))}&hl=en`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  return parseSearchPage(await res.text());
}
