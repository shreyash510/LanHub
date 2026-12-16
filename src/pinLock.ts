import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'crypto';
import { EventEmitter } from 'events';
import { promisify } from 'util';

const scrypt = promisify(scryptCb) as (pin: string, salt: Buffer, keylen: number) => Promise<Buffer>;

/** Minimal secret store (vscode.SecretStorage-compatible). */
export interface SecretStore {
  get(key: string): Thenable<string | undefined>;
  store(key: string, value: string): Thenable<void>;
  delete(key: string): Thenable<void>;
}

/** Minimal key/value store (vscode.Memento-compatible). */
export interface StateStore {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): Thenable<void>;
}

/** off = no PIN set (no lock screen). */
export type LockState = 'off' | 'locked' | 'unlocked';

export type UnlockResult = { ok: true } | { ok: false; retryAfterMs: number; attemptsLeft?: number };

export const PIN_KEY = 'lanChess.pin';
const FAIL_KEY = 'lanChess.pinFailures';
/** Sync mirror of "a PIN is set" (secret storage is async). */
const ENABLED_KEY = 'lanChess.pinEnabled';
const FREE_ATTEMPTS = 5;
const BASE_WAIT_MS = 30_000;
const MAX_WAIT_MS = 15 * 60_000;

export const isValidPin = (pin: unknown): pin is string => typeof pin === 'string' && /^\d{4}$/.test(pin);

/**
 * Optional 4-digit PIN lock for the extension UI (off until the user sets a PIN).
 * - The PIN is stored only as scrypt(pin, random salt) in secret storage.
 * - Wrong attempts are rate-limited: after 5, wait 30s, doubling up to 15 min
 *   (persisted, so restarting VS Code doesn't reset it).
 * - When a PIN is set, starts locked on every VS Code start.
 */
export class PinLock {
  private unlocked = false;
  private readonly emitter = new EventEmitter();

  constructor(
    private readonly secrets: SecretStore,
    private readonly state: StateStore,
    private readonly now: () => number = Date.now,
  ) {}

  /** Call once at startup: syncs the "PIN is set" flag with secret storage. */
  async init(): Promise<void> {
    await this.state.update(ENABLED_KEY, (await this.hasPin()) || undefined);
  }

  /** True when the user has set a PIN. */
  isEnabled(): boolean {
    return this.state.get<boolean>(ENABLED_KEY, false) === true;
  }

  async getState(): Promise<LockState> {
    if (!this.isEnabled()) {
      return 'off';
    }
    return this.unlocked ? 'unlocked' : 'locked';
  }

  /** True when the UI may show content: no PIN set, or unlocked with the PIN. */
  isUnlocked(): boolean {
    return !this.isEnabled() || this.unlocked;
  }

  async hasPin(): Promise<boolean> {
    return !!(await this.secrets.get(PIN_KEY));
  }

  /** Sets (or replaces) the PIN and unlocks. */
  async setPin(pin: string): Promise<void> {
    if (!isValidPin(pin)) {
      throw new Error('PIN must be exactly 4 digits');
    }
    const salt = randomBytes(16);
    const hash = await scrypt(pin, salt, 32);
    await this.secrets.store(PIN_KEY, `${salt.toString('hex')}:${hash.toString('hex')}`);
    await this.state.update(FAIL_KEY, undefined);
    await this.state.update(ENABLED_KEY, true);
    this.setUnlocked(true);
  }

  async unlock(pin: string): Promise<UnlockResult> {
    const wait = this.waitMs();
    if (wait > 0) {
      return { ok: false, retryAfterMs: wait };
    }
    if (isValidPin(pin) && (await this.matches(pin))) {
      await this.state.update(FAIL_KEY, undefined);
      this.setUnlocked(true);
      return { ok: true };
    }
    const count = this.failures().count + 1;
    const over = count - FREE_ATTEMPTS;
    const until = over > 0 ? this.now() + Math.min(MAX_WAIT_MS, BASE_WAIT_MS * 2 ** (over - 1)) : 0;
    await this.state.update(FAIL_KEY, { count, until });
    return { ok: false, retryAfterMs: Math.max(0, until - this.now()), attemptsLeft: Math.max(0, FREE_ATTEMPTS - count) };
  }

  /** Checks a PIN without changing lock state (e.g. before changing the PIN). */
  async check(pin: string): Promise<boolean> {
    return this.waitMs() === 0 && isValidPin(pin) && this.matches(pin);
  }

  /** Locks (only has an effect when a PIN is set). */
  lock() {
    this.setUnlocked(false);
  }

  /** Turns the PIN lock off. Forgot-PIN callers must wipe private data first. */
  async removePin(): Promise<void> {
    await this.secrets.delete(PIN_KEY);
    await this.state.update(FAIL_KEY, undefined);
    await this.state.update(ENABLED_KEY, undefined);
    this.setUnlocked(false);
  }

  /** Milliseconds until another attempt is allowed (0 = now). */
  waitMs(): number {
    return Math.max(0, this.failures().until - this.now());
  }

  onDidChange(listener: () => void) {
    this.emitter.on('change', listener);
  }

  private failures(): { count: number; until: number } {
    const f = this.state.get<{ count?: number; until?: number } | undefined>(FAIL_KEY, undefined);
    return { count: f?.count ?? 0, until: f?.until ?? 0 };
  }

  private async matches(pin: string): Promise<boolean> {
    const stored = await this.secrets.get(PIN_KEY);
    const [saltHex, hashHex] = stored?.split(':') ?? [];
    if (!saltHex || !hashHex) {
      return false;
    }
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scrypt(pin, Buffer.from(saltHex, 'hex'), expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  private setUnlocked(v: boolean) {
    if (this.unlocked !== v) {
      this.unlocked = v;
    }
    this.emitter.emit('change');
  }
}
