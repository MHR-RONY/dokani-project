// Demonstrates: AES-256-GCM with a key version and additional authenticated data that binds a blob to its own document, so a copied blob fails to decrypt.
// Also a constant-time compare that hashes first so length does not leak. Copied from the production source. Added: this header. References to private design documents and to a payment provider name were reworded. Not runnable on its own.

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.ts";

export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

export const randomToken = (bytes = 32): string => randomBytes(bytes).toString("base64url");

export const sixDigitCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, "0");

// auth_codes.codeHash: HMAC-SHA256 of "email:code" with a server key (the design notes).
export const codeHash = (email: string, code: string): string =>
  createHmac("sha256", env().CODE_HMAC_SECRET).update(`${email}:${code}`).digest("hex");

// Constant time, and hashing first hides the length too.
export function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

// the design notes. AAD binds the blob to its document, so a copied blob fails to decrypt.
export interface EncryptedBlob {
  alg: "aes-256-gcm";
  keyVersion: number;
  nonce: string;
  authTag: string;
  ciphertext: string;
}

export function encryptBlob(plaintext: string, aad: string): EncryptedBlob {
  const { current, keys } = env().ENCRYPTION_KEYS;
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys.get(current) as Buffer, nonce);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    alg: "aes-256-gcm",
    keyVersion: current,
    nonce: nonce.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

// Throws when the key version is unknown, the blob was changed, or the AAD differs.
export function decryptBlob(blob: EncryptedBlob, aad: string): string {
  const key = env().ENCRYPTION_KEYS.keys.get(blob.keyVersion);
  if (!key) throw new Error(`Unknown encryption key version ${blob.keyVersion}`);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(blob.nonce, "base64"));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(blob.authTag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(blob.ciphertext, "base64")), decipher.final()]).toString("utf8");
}
