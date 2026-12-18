import * as crypto from 'node:crypto';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export const PRIVATE_DIR_MODE = 0o700;
export const PRIVATE_FILE_MODE = 0o600;
export const ENCRYPTED_MAGIC = Buffer.from('YTENC1\0\0', 'ascii');

const KEY_LENGTH_BYTES = 32;
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const MIN_ENCRYPTED_BYTES = ENCRYPTED_MAGIC.byteLength + IV_LENGTH_BYTES + AUTH_TAG_LENGTH_BYTES;
const VAULT_KEY_FILE = 'vault.key';

function buildTempPath(targetPath: string): string {
  const rand = crypto.randomBytes(6).toString('hex');
  return `${targetPath}.${process.pid}.${Date.now()}.${rand}.tmp`;
}

async function renameWithRetry(src: string, dest: string): Promise<void> {
  const delays = [15, 45, 100];
  let lastErr: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      await fs.rename(src, dest);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (attempt < delays.length && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
        await new Promise((r) => setTimeout(r, delays[attempt]));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function writeFileAtomic(targetPath: string, data: string | Buffer): Promise<void> {
  const tmpPath = buildTempPath(targetPath);
  try {
    await fs.writeFile(tmpPath, data, { mode: PRIVATE_FILE_MODE });
    await fs.chmod(tmpPath, PRIVATE_FILE_MODE).catch(() => {});
    await renameWithRetry(tmpPath, targetPath);
    await fs.chmod(targetPath, PRIVATE_FILE_MODE).catch(() => {});
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export function writeFileAtomicSync(targetPath: string, data: string | Buffer): void {
  const tmpPath = buildTempPath(targetPath);
  try {
    fsSync.writeFileSync(tmpPath, data, { mode: PRIVATE_FILE_MODE });
    try { fsSync.chmodSync(tmpPath, PRIVATE_FILE_MODE); } catch {}
    fsSync.renameSync(tmpPath, targetPath);
    try { fsSync.chmodSync(targetPath, PRIVATE_FILE_MODE); } catch {}
  } catch (err) {
    try { fsSync.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

export function isEncryptedPayload(buf: Buffer): boolean {
  return buf.byteLength >= MIN_ENCRYPTED_BYTES && buf.subarray(0, ENCRYPTED_MAGIC.byteLength).equals(ENCRYPTED_MAGIC);
}

export class VaultCipher {
  private readonly key: Buffer;

  constructor(key: Buffer) {
    if (!Buffer.isBuffer(key) || key.byteLength !== KEY_LENGTH_BYTES) {
      throw new Error(`VaultCipher requires a ${KEY_LENGTH_BYTES}-byte key.`);
    }
    this.key = Buffer.from(key);
  }

  encrypt(plain: Buffer): Buffer {
    const iv = crypto.randomBytes(IV_LENGTH_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return Buffer.concat([ENCRYPTED_MAGIC, iv, authTag, encrypted]);
  }

  decrypt(payload: Buffer): Buffer {
    if (!isEncryptedPayload(payload)) {
      // Backward-compatible read of legacy plaintext vault files.
      return payload;
    }
    const ivStart = ENCRYPTED_MAGIC.byteLength;
    const tagStart = ivStart + IV_LENGTH_BYTES;
    const dataStart = tagStart + AUTH_TAG_LENGTH_BYTES;

    const iv = payload.subarray(ivStart, tagStart);
    const authTag = payload.subarray(tagStart, dataStart);
    const ciphertext = payload.subarray(dataStart);

    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }

  encryptText(text: string): Buffer {
    return this.encrypt(Buffer.from(text, 'utf-8'));
  }

  decryptText(payload: Buffer): string {
    return this.decrypt(payload).toString('utf-8');
  }
}

export async function initVaultCipher(storeDir: string, storage: SafeStorageLike): Promise<VaultCipher | null> {
  await fs.mkdir(storeDir, { recursive: true, mode: PRIVATE_DIR_MODE });
  await fs.chmod(storeDir, PRIVATE_DIR_MODE).catch(() => {});

  if (!storage.isEncryptionAvailable()) {
    return null;
  }

  const keyPath = path.join(storeDir, VAULT_KEY_FILE);
  try {
    const wrapped = await fs.readFile(keyPath);
    const decoded = storage.decryptString(wrapped);
    const key = Buffer.from(decoded, 'base64');
    if (key.byteLength !== KEY_LENGTH_BYTES) {
      throw new Error('Stored vault key has an invalid length.');
    }
    return new VaultCipher(key);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      // Never silently overwrite an existing vault.key — doing so would make encrypted vault data unrecoverable.
      throw err;
    }
  }

  const freshKey = crypto.randomBytes(KEY_LENGTH_BYTES);
  const wrapped = storage.encryptString(freshKey.toString('base64'));
  await writeFileAtomic(keyPath, wrapped);
  return new VaultCipher(freshKey);
}
