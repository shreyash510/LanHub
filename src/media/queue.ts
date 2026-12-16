/** A video that can be played from a list. */
export interface Track {
  title: string;
  url: string;
}

/**
 * The list that "Next" walks through: search results or Recent and Saved.
 * The cmd terminal (/next) and the Next button share one, so they always agree.
 */
export class PlayQueue {
  private list: Track[] = [];
  /** Which one is playing (-1: none from this list). */
  private at = -1;

  /** `same`: one key for every way to write a link to the same video. */
  constructor(private readonly same: (url: string) => string | undefined) {}

  get isEmpty() {
    return this.list.length === 0;
  }

  /** A new list. Next starts at its first one. */
  set(list: Track[]) {
    this.list = [...list];
    this.at = -1;
  }

  /** Something started to play. `at`: its place in the list, when it was picked from there. */
  played(url: string, at?: number) {
    const key = this.same(url);
    const isIt = (t?: Track) => !!t && key !== undefined && this.same(t.url) === key;
    this.at = at !== undefined && isIt(this.list[at]) ? at : this.list.findIndex(isIt);
  }

  /** The one after what is playing, with its place in the list. */
  next(): (Track & { at: number }) | undefined {
    const t = this.list[this.at + 1];
    return t && { ...t, at: this.at + 1 };
  }

  /** The same list with each video only once. */
  unique(list: Track[]): Track[] {
    const seen = new Set<string>();
    return list.filter((t) => {
      const key = this.same(t.url) ?? t.url;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
}
