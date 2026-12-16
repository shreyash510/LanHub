import { MediaItem, MediaProvider } from './types';
import { youtubeProvider } from './youtube';

/** Add new platforms here (one file per provider). */
export const providers: MediaProvider[] = [youtubeProvider];

export function resolve(url: string): { provider: MediaProvider; item: MediaItem } | undefined {
  for (const provider of providers) {
    const item = provider.parse(url);
    if (item) {
      return { provider, item };
    }
  }
  return undefined;
}
