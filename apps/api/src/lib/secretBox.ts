import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Decodes a base64 key and checks it is exactly 32 bytes (AES-256). Null if it is not. */
export function decodeEncryptionKey(base64: string): Buffer | null {
  const key = Buffer.from(base64, 'base64');
  // Buffer.from ignores invalid characters, so compare with a clean re-encoding.
  const normalized = base64.replace(/=+$/, '');
  if (key.length !== KEY_BYTES || key.toString('base64').replace(/=+$/, '') !== normalized) {
    return null;
  }
  return key;
}

/**
 * Encrypts secrets (such as a connection's access tokens) before they are stored.
 * AES-256-GCM: the result cannot be read or altered without the key.
 * Stored form: `v1.<iv>.<auth tag>.<ciphertext>`, each part base64url.
 */
export function createSecretBox(base64Key: string) {
  const key = decodeEncryptionKey(base64Key);
  if (!key) throw new Error('The encryption key must be 32 bytes, base64-encoded');

  return {
    encrypt(plaintext: string): string {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return [VERSION, iv, cipher.getAuthTag(), ciphertext]
        .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
        .join('.');
    },

    /** Throws if the value was tampered with, truncated, or encrypted with another key. */
    decrypt(stored: string): string {
      const [version, iv, tag, ciphertext, ...rest] = stored.split('.');
      if (version !== VERSION || !iv || !tag || ciphertext === undefined || rest.length > 0) {
        throw new Error('Unrecognized encrypted value');
      }
      const ivBytes = Buffer.from(iv, 'base64url');
      const tagBytes = Buffer.from(tag, 'base64url');
      // A shortened tag would be far easier to forge, so only the full length is accepted.
      if (ivBytes.length !== IV_BYTES || tagBytes.length !== TAG_BYTES) {
        throw new Error('Unrecognized encrypted value');
      }
      const decipher = createDecipheriv('aes-256-gcm', key, ivBytes, {
        authTagLength: TAG_BYTES,
      });
      decipher.setAuthTag(tagBytes);
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertext, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    },
  };
}

export type SecretBox = ReturnType<typeof createSecretBox>;
