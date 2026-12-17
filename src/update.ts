import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { UPDATE_PUBLIC_KEY } from './updateKey';

/**
 * Updates shared between colleagues: signed VSIX and standalone setup assets.
 * Both use a signature over "version\nsha256(file)".
 */

export interface UpdateInfo {
  version: string;
  sig: string;
}

/** Compare versions like 0.10.2 and 0.9.0. Returns >0 if a is newer. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export const isVersion = (v: unknown): v is string => typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v);

/** True if this file really is LAN Chess `version`, signed by the developer. */
export function verifyUpdate(data: Buffer, info: UpdateInfo, publicKey = UPDATE_PUBLIC_KEY): boolean {
  if (!isVersion(info.version) || typeof info.sig !== 'string') return false;
  try {
    const hash = crypto.createHash('sha256').update(data).digest('hex');
    return crypto.verify(null, Buffer.from(`${info.version}\n${hash}`), publicKey, Buffer.from(info.sig, 'base64'));
  } catch {
    return false;
  }
}

/** The update this computer can share: <storage>/update/update.vsix + update.json. */
export function updatePaths(dataDir: string) {
  const dir = path.join(dataDir, 'update');
  return { dir, file: path.join(dir, 'update.vsix'), info: path.join(dir, 'update.json') };
}

export function setupUpdatePaths(dataDir: string) {
  const dir = path.join(dataDir, 'update');
  return { dir, file: path.join(dir, 'setup.ps1'), info: path.join(dir, 'setup.json') };
}

/** Read and check the update this computer has, if any. */
export function loadSharedUpdate(dataDir: string): (UpdateInfo & { file: string }) | undefined {
  const p = updatePaths(dataDir);
  try {
    const info = JSON.parse(fs.readFileSync(p.info, 'utf8')) as UpdateInfo;
    if (verifyUpdate(fs.readFileSync(p.file), info)) return { ...info, file: p.file };
  } catch {
    // none, or broken
  }
  return undefined;
}

/** Keep a checked update so this computer shares it too. */
export function saveSharedUpdate(dataDir: string, data: Buffer, info: UpdateInfo) {
  const p = updatePaths(dataDir);
  fs.mkdirSync(p.dir, { recursive: true });
  fs.writeFileSync(p.file, data);
  fs.writeFileSync(p.info, JSON.stringify({ version: info.version, sig: info.sig }));
}

export function loadSharedSetupUpdate(dataDir: string): (UpdateInfo & { file: string }) | undefined {
  const p = setupUpdatePaths(dataDir);
  try {
    const info = JSON.parse(fs.readFileSync(p.info, 'utf8')) as UpdateInfo;
    if (verifyUpdate(fs.readFileSync(p.file), info)) return { ...info, file: p.file };
  } catch { /* absent or invalid */ }
  return undefined;
}

export function saveSharedSetupUpdate(dataDir: string, data: Buffer, info: UpdateInfo) {
  const p = setupUpdatePaths(dataDir);
  fs.mkdirSync(p.dir, { recursive: true });
  fs.writeFileSync(p.file, data);
  fs.writeFileSync(p.info, JSON.stringify({ version: info.version, sig: info.sig }));
}
