/** AES-256-GCM encryption for user-owned API keys. Key derived from KEY_ENCRYPTION_SECRET with HKDF. */
const keyCache = new Map<string, CryptoKey>();
async function getKey(secret: string, userId: string): Promise<CryptoKey> {
  const id = `${userId}`;
  const hit = keyCache.get(id);
  if (hit) return hit;
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "HKDF", false, ["deriveKey"]);
  // Per-user derived key: a row copied to another user's id cannot be decrypted for them.
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("kensei-user-keys-v1"), info: new TextEncoder().encode(userId) },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
  if (keyCache.size > 1000) keyCache.clear();
  keyCache.set(id, key);
  return key;
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function encryptSecret(secret: string, userId: string, plaintext: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await getKey(secret, userId), new TextEncoder().encode(plaintext));
  return { ciphertext: b64(new Uint8Array(ct)), iv: b64(iv) };
}
export async function decryptSecret(secret: string, userId: string, ciphertext: string, iv: string) {
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await getKey(secret, userId), unb64(ciphertext));
  return new TextDecoder().decode(pt);
}
