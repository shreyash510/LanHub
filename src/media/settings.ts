/** Appearance/behaviour settings, shared by the extension, sidebar and Electron windows. */
export interface CardSettings {
  /** 0–95 (%). 0 = solid, 95 = barely visible (100 would make the window invisible but still block clicks). */
  transparency: number;
  /** 0–80 (%). Black overlay over the video. */
  darkness: number;
  /** Keep the card, the YouTube window and the browser above other windows. */
  alwaysOnTop: boolean;
  /** Small YouTube window: zoom out and let the video fill the window. */
  youtubeCompact: boolean;
  /** Where videos clicked in the "Open YouTube" window play. */
  youtubeVideosIn: 'window' | 'card';
}

export const DEFAULT_SETTINGS: CardSettings = {
  transparency: 0,
  darkness: 0,
  alwaysOnTop: true,
  youtubeCompact: true,
  youtubeVideosIn: 'window',
};

export const SECTION = 'lanChess.media';

const clamp = (n: unknown, min: number, max: number, def: number) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def;
};

/** Validates/clamps any input into a safe CardSettings object. */
export function normalizeSettings(raw: Partial<Record<keyof CardSettings, unknown>> | undefined): CardSettings {
  return {
    transparency: clamp(raw?.transparency, 0, 95, DEFAULT_SETTINGS.transparency),
    darkness: clamp(raw?.darkness, 0, 80, DEFAULT_SETTINGS.darkness),
    alwaysOnTop: typeof raw?.alwaysOnTop === 'boolean' ? raw.alwaysOnTop : DEFAULT_SETTINGS.alwaysOnTop,
    youtubeCompact: typeof raw?.youtubeCompact === 'boolean' ? raw.youtubeCompact : DEFAULT_SETTINGS.youtubeCompact,
    youtubeVideosIn: raw?.youtubeVideosIn === 'card' ? 'card' : 'window',
  };
}
