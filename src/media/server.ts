import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as path from 'path';
import { providers } from './providers/registry';

/**
 * Small local HTTP server that hosts the floating-card player pages.
 *
 * Why: YouTube embeds refuse to play from file:// or unusual origins ("Error 153").
 * Serving the page from http://127.0.0.1 gives YouTube a normal origin/referrer.
 * Only reachable from this computer.
 */
export class PlayerServer {
  private server?: http.Server;
  private port?: number;

  /** @param mediaDir folder containing the card HTML templates (e.g. youtube-card.html) */
  constructor(private readonly mediaDir: string) {}

  async start(): Promise<number> {
    if (this.port) {
      return this.port;
    }
    this.server = http.createServer((req, res) => this.handle(req, res));
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', () => resolve());
    });
    this.port = (this.server.address() as AddressInfo).port;
    return this.port;
  }

  dispose() {
    this.server?.close();
    this.server = undefined;
    this.port = undefined;
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const match = /^\/card\/([a-z0-9-]+)$/.exec(url.pathname);
    const provider = match && providers.find((p) => p.id === match[1]);
    // Re-parse through the provider so only valid ids reach the page.
    const item = provider?.parse(url.searchParams.get('id') ?? '');
    const template = provider && path.join(this.mediaDir, `${provider.id}-card.html`);

    if (!provider || !item || !template || !fs.existsSync(template)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    const start = Math.max(0, Math.floor(Number(url.searchParams.get('start')) || 0));
    const html = fs
      .readFileSync(template, 'utf8')
      .replace('__VIDEO_ID__', JSON.stringify(item.id))
      .replace('__START__', String(start));

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cache-Control': 'no-store',
    });
    res.end(html);
  }
}

/** URL of the card page for an item. */
export function cardUrl(port: number, providerId: string, id: string, startSeconds?: number): string {
  const params = new URLSearchParams({ id });
  if (startSeconds) {
    params.set('start', String(startSeconds));
  }
  return `http://127.0.0.1:${port}/card/${providerId}?${params}`;
}
