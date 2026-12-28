/**
 * Everything the sync server sees is made here. One code, held only by the
 * reader's devices, yields three unrelated values: the id that finds the data,
 * a key for naming records, and the key that encrypts them. None of them can be
 * worked back to the code or to each other.
 */

/** Crockford's base 32: no I, L, O or U, so nothing in a code can be misread. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** 26 characters of 5 bits: 130 bits, far beyond guessing. */
const CODE_LENGTH = 26;

export function generateCode(): string {
  // 256 is a multiple of 32, so the remainder is unbiased.
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return [...bytes].map((b) => ALPHABET.charAt(b % 32)).join('');
}

/** Tidies up a typed code, or returns undefined if it cannot be one. */
export function parseCode(input: string): string | undefined {
  const code = input
    .toUpperCase()
    .replace(/[\s-]/gu, '')
    .replace(/O/gu, '0')
    .replace(/[IL]/gu, '1');
  return code.length === CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c))
    ? code
    : undefined;
}

export const formatCode = (code: string): string => code.match(/.{1,4}/gu)?.join('-') ?? code;

const utf8 = new TextEncoder();
const hex = (bytes: ArrayBuffer): string =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

export interface SyncKeys {
  id: string;
  naming: CryptoKey;
  encryption: CryptoKey;
}

export async function deriveKeys(code: string): Promise<SyncKeys> {
  const base = await crypto.subtle.importKey('raw', utf8.encode(code), 'HKDF', false, [
    'deriveBits',
    'deriveKey',
  ]);
  const hkdf = (info: string): HkdfParams => ({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: utf8.encode('shnayim-mikra-sync-v1'),
    info: utf8.encode(info),
  });
  const [id, naming, encryption] = await Promise.all([
    crypto.subtle.deriveBits(hkdf('id'), base, 256),
    crypto.subtle.deriveKey(
      hkdf('naming'),
      base,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign'],
    ),
    crypto.subtle.deriveKey(hkdf('encryption'), base, { name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]),
  ]);
  return { id: hex(id), naming, encryption };
}

/** The name a reading is stored under, which does not reveal which reading it is. */
export async function recordName(keys: SyncKeys, readingKey: string): Promise<string> {
  return hex(await crypto.subtle.sign('HMAC', keys.naming, utf8.encode(readingKey)));
}

const through = (
  bytes: Uint8Array<ArrayBuffer>,
  stream: CompressionStream | DecompressionStream,
): Promise<ArrayBuffer> => new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer();

const IV_LENGTH = 12;

/** Compresses and encrypts. The name is authenticated too, so records cannot be swapped. */
export async function seal(keys: SyncKeys, name: string, value: unknown): Promise<string> {
  const packed = await through(utf8.encode(JSON.stringify(value)), new CompressionStream('gzip'));
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8.encode(name) },
    keys.encryption,
    packed,
  );
  let binary = '';
  for (const byte of [...iv, ...new Uint8Array(sealed)]) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function unseal(keys: SyncKeys, name: string, data: string): Promise<unknown> {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const packed = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, IV_LENGTH), additionalData: utf8.encode(name) },
    keys.encryption,
    bytes.slice(IV_LENGTH),
  );
  const text = await through(new Uint8Array(packed), new DecompressionStream('gzip'));
  return JSON.parse(new TextDecoder().decode(text));
}
