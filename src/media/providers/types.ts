/** Result of resolving a URL with a provider. */
export interface MediaItem {
  providerId: string;
  /** Platform-specific id, e.g. YouTube video id. */
  id: string;
  /** Original URL the user entered. */
  sourceUrl: string;
  /** Start time in seconds, if the URL had one. */
  startSeconds?: number;
}

export interface MediaProvider {
  /** Stable id, e.g. "youtube", "netflix". */
  id: string;
  label: string;
  /** True for DRM platforms (Netflix, etc.) that must use the Electron helper window. */
  needsDrm: boolean;
  /** Returns a MediaItem if this provider can handle the URL, otherwise undefined. */
  parse(url: string): MediaItem | undefined;
  /** URL the player should load for this item. */
  getEmbedUrl(item: MediaItem): string;
  /** Canonical page URL for the item (used as the key for Saved videos). */
  getWatchUrl(item: MediaItem): string;
  /** Thumbnail image URL for history lists (optional). */
  getThumbnail?(item: MediaItem): string;
  /** Looks up a human-readable title (optional, may hit the network). */
  fetchTitle?(item: MediaItem): Promise<string | undefined>;
}
