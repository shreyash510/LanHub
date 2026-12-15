import { execFile } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { promisify } from 'util';

/**
 * Finds or installs the Electron runtime for the LAN Chess window.
 * (Copied from vscode-media; it can also use the copy vscode-media already downloaded.)
 *
 *  - Development: uses node_modules/electron (from `npm install`).
 *  - Installed .vsix (no node_modules): downloads the official Electron build
 *    for this OS once into the extension's global storage, verifies its
 *    SHA-256 against Electron's published SHASUMS256.txt, and extracts it.
 */

export const ELECTRON_VERSION = '45.5.0';

const run = promisify(execFile);

export type Progress = (message: string, percent?: number) => void;

function platformInfo(): { assetPlatform: string; exe: string } {
  switch (process.platform) {
    case 'win32':
      return { assetPlatform: 'win32', exe: 'electron.exe' };
    case 'darwin':
      return { assetPlatform: 'darwin', exe: path.join('Electron.app', 'Contents', 'MacOS', 'Electron') };
    case 'linux':
      return { assetPlatform: 'linux', exe: 'electron' };
    default:
      throw new Error(`Unsupported platform: ${process.platform}`);
  }
}

export function assetName(version = ELECTRON_VERSION, platform = platformInfo().assetPlatform, arch = process.arch): string {
  return `electron-v${version}-${platform}-${arch}.zip`;
}

/** Parses Electron's SHASUMS256.txt ("<hash> *<file>") and returns the hash for `file`. */
export function findChecksum(shasums: string, file: string): string | undefined {
  for (const line of shasums.split(/\r?\n/)) {
    const m = /^([a-f0-9]{64})\s+\*?(.+)$/.exec(line.trim());
    if (m && m[2] === file) {
      return m[1];
    }
  }
  return undefined;
}

/** Electron from node_modules (development checkout), if present. */
function devBinary(extensionPath: string): string | undefined {
  const dir = path.join(extensionPath, 'node_modules', 'electron');
  const pathFile = path.join(dir, 'path.txt');
  if (!fs.existsSync(pathFile)) {
    return undefined;
  }
  const exe = path.join(dir, 'dist', fs.readFileSync(pathFile, 'utf8').trim());
  return fs.existsSync(exe) ? exe : undefined;
}

/** Returns the path to an Electron executable, downloading it first if needed. */
export async function ensureElectron(
  extensionPath: string,
  storageDir: string,
  progress: Progress,
  /** Other folders that may already hold this Electron (like vscode-media's). */
  alsoLookIn: string[] = []
): Promise<string> {
  const dev = devBinary(extensionPath);
  if (dev) {
    return dev;
  }

  const { exe } = platformInfo();
  const file = assetName();
  const installDir = path.join(storageDir, file.replace(/\.zip$/, ''));
  const installedExe = path.join(installDir, exe);
  if (fs.existsSync(installedExe)) {
    return installedExe;
  }
  for (const dir of alsoLookIn) {
    const other = path.join(dir, file.replace(/\.zip$/, ''), exe);
    if (fs.existsSync(other)) return other;
  }

  const base = `https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}`;
  fs.mkdirSync(storageDir, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(storageDir, 'download-'));
  try {
    progress('Checking download…');
    const sumsRes = await fetch(`${base}/SHASUMS256.txt`, { signal: AbortSignal.timeout(30_000) });
    if (!sumsRes.ok) {
      throw new Error(`could not get checksums (HTTP ${sumsRes.status})`);
    }
    const expected = findChecksum(await sumsRes.text(), file);
    if (!expected) {
      throw new Error(`no published checksum for ${file}`);
    }

    const zipPath = path.join(tmp, file);
    const res = await fetch(`${base}/${file}`);
    if (!res.ok || !res.body) {
      throw new Error(`download failed (HTTP ${res.status})`);
    }
    const total = Number(res.headers.get('content-length')) || 0;
    const hash = createHash('sha256');
    let done = 0;
    let lastPct = -1;
    const body = Readable.fromWeb(res.body as import('stream/web').ReadableStream);
    body.on('data', (chunk: Buffer) => {
      hash.update(chunk);
      done += chunk.length;
      const pct = total ? Math.floor((done / total) * 100) : 0;
      if (pct !== lastPct) {
        lastPct = pct;
        progress(`Downloading the window (${Math.round(done / 1e6)} / ${Math.round(total / 1e6)} MB)…`, pct);
      }
    });
    await pipeline(body, fs.createWriteStream(zipPath));

    if (hash.digest('hex') !== expected) {
      throw new Error('downloaded file failed the checksum check');
    }

    progress('Unpacking…');
    const extractDir = path.join(tmp, 'x');
    fs.mkdirSync(extractDir);
    await extract(zipPath, extractDir);
    if (!fs.existsSync(path.join(extractDir, exe))) {
      throw new Error('unpacked files are incomplete');
    }
    if (process.platform !== 'win32') {
      fs.chmodSync(path.join(extractDir, exe), 0o755);
    }
    fs.rmSync(installDir, { recursive: true, force: true });
    fs.renameSync(extractDir, installDir);
    return installedExe;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Extracts a zip with the OS's built-in tools. */
async function extract(zip: string, dest: string) {
  if (process.platform === 'win32') {
    const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    try {
      await run(tar, ['-xf', zip, '-C', dest], { windowsHide: true, maxBuffer: 1 << 24 });
      return;
    } catch {
      // Older Windows: fall back to PowerShell.
      await run(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${dest.replace(/'/g, "''")}' -Force`],
        { windowsHide: true, maxBuffer: 1 << 24 },
      );
      return;
    }
  }
  if (process.platform === 'darwin') {
    // ditto keeps the .app bundle's symlinks and permissions intact.
    await run('ditto', ['-x', '-k', zip, dest], { maxBuffer: 1 << 24 });
    return;
  }
  await run('unzip', ['-q', '-o', zip, '-d', dest], { maxBuffer: 1 << 24 });
}

/** Default storage location when running outside VS Code (tests). */
export const defaultStorageDir = () => path.join(os.tmpdir(), 'lan-chess-electron');
