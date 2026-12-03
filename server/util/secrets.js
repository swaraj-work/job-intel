import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DB_PATH } from '../db.js';

// AES-256-GCM sealing for secrets kept in a user's workspace (Gmail refresh token, AI API key).
// `context` is authenticated but not stored, so a value copied into another workspace cannot be opened there.
export function createSealer(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Encryption key must be 32 bytes');
  return {
    seal(value, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(context));
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url')).join('.');
    },
    unseal(sealed, context) {
      const [iv, tag, data] = String(sealed).split('.').map((part) => Buffer.from(part, 'base64url'));
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    },
  };
}

let appKey;

// The app key comes from APP_SECRET_KEY (32 bytes, base64). Without it, a key file is created next to the
// catalog database on first use, so it lives on the same persistent volume as the data it protects.
export function appSealer() {
  if (!appKey) {
    if (process.env.APP_SECRET_KEY) {
      appKey = Buffer.from(process.env.APP_SECRET_KEY, 'base64');
      if (appKey.length !== 32) throw new Error('APP_SECRET_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)');
    } else {
      const file = `${DB_PATH}.key`;
      try {
        appKey = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        fs.writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600, flag: 'wx' });
        appKey = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
      }
      if (appKey.length !== 32) throw new Error(`${file} does not hold a 32-byte key`);
    }
  }
  return createSealer(appKey);
}
