import { createHash, randomBytes } from 'node:crypto';
import { DES, CBC } from 'des.js';
import JSON5 from 'json5';

const CBCDES = CBC.instantiate(DES);

export const DH_PRIME = 791658605174853458830696113306796803n;
const DH_ROOT = 5n;
function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  base %= modulus;
  while (exponent > 0n) {
    if (exponent & 1n) result = (result * base) % modulus;
    exponent >>= 1n;
    base = (base * base) % modulus;
  }
  return result;
}

function md5Latin1(value: string): string {
  const bytes = Buffer.from([...value].map((char) => char.charCodeAt(0) & 0xff));
  return createHash('md5').update(bytes).digest('hex');
}

function magicByte(value: number): number {
  if (value >= 48 && value <= 57) return value - 48;
  if (value >= 65 && value <= 71) return value - 55;
  if (value >= 97 && value <= 102) return value - 87;
  return 0;
}

function encodeMagic(value: number | string): string {
  if (typeof value === 'number') {
    const bytes: number[] = [];
    for (let shift = 24; shift >= 0; shift -= 8) {
      if (value >= 2 ** shift) bytes.push((Math.floor(value / 2 ** shift) & 0xff));
    }
    return String.fromCharCode(...bytes);
  }
  if (!value.startsWith('0x')) return '';
  const hex = value.slice(2);
  const bytes: number[] = [];
  for (let end = hex.length; end > 0;) {
    let byte = 0;
    for (let nibble = 0; nibble < 2 && end > 0; nibble += 1) {
      byte += magicByte(hex.charCodeAt(--end)) << (nibble * 4);
    }
    bytes.unshift(byte);
  }
  return String.fromCharCode(...bytes);
}

function base64Weird(input: string): string {
  const bytes = Buffer.from([...input].map((char) => char.charCodeAt(0) & 0xff));
  return bytes.toString('base64').replace(/=+$/, '').replaceAll('+', '_').replaceAll('/', '.');
}

export function formatNid(seq: number, sidOrLid: string, secret: string, nidType = 0): string {
  const s = (code: number) => String.fromCharCode(code & 0xffff);
  const seqBytes = encodeMagic(seq);
  const sessionBytes = sidOrLid ? encodeMagic(sidOrLid) : '';
  const typeBytes = nidType ? encodeMagic(nidType) : '';
  const prefix = (seqBytes ? s(64 + seqBytes.length) + seqBytes : '')
    + (sessionBytes ? s(96 + sessionBytes.length) + sessionBytes : '')
    + (typeBytes ? s(128 + typeBytes.length) + typeBytes : '');
  const payload = prefix + (secret ? s(secret.length) + secret : '');
  const digest = `0x${md5Latin1(payload)}`;
  const digestBytes = encodeMagic(digest);
  return base64Weird(s(32 + digestBytes.length) + digestBytes + prefix);
}

export function newDiffieHellman(): { privateKey: bigint; publicKey: string } {
  const random = BigInt(`0x${randomBytes(16).toString('hex')}`) || 1n;
  const privateKey = random % (DH_PRIME - 2n) + 1n;
  return { privateKey, publicKey: modPow(DH_ROOT, privateKey, DH_PRIME).toString() };
}

export function sharedSecret(remotePublic: string, privateKey: bigint): string {
  return modPow(BigInt(remotePublic), privateKey, DH_PRIME).toString();
}

export function passwordDigest(password: string): Buffer {
  return createHash('md5').update(Buffer.from(password, 'latin1')).digest();
}

export function encryptPassword(password: string, secret: string): string {
  return encryptPasswordDigest(passwordDigest(password), secret);
}

export function encryptPasswordDigest(digest: Buffer, secret: string): string {
  const key = createHash('md5').update(secret, 'utf8').digest().subarray(0, 8);
  const des = new CBCDES({ key: [...key], iv: Array(8).fill(0), type: 'encrypt', padding: false });
  const encrypted = Buffer.from([...des.update([...digest]), ...des.final()]);
  return encrypted.toString('hex');
}

export function encryptOpaqueData(data: Buffer, secret: string): string {
  const alignedLength = Math.ceil((data.length + 8) / 8) * 8;
  const leadingLength = alignedLength - data.length;
  const framed = Buffer.alloc(alignedLength, 0xff);
  framed[0] = leadingLength;
  data.copy(framed, leadingLength);
  const key = [...createHash('md5').update(secret, 'utf8').digest().subarray(0, 8)];
  const des = new CBCDES({ key, iv: Array(8).fill(0), type: 'encrypt', padding: false });
  const ciphertext = Buffer.from([...des.update([...framed]), ...des.final()]);
  return ciphertext.toString('base64').replace(/=+$/, '');
}

export function flattenMipc(value: unknown, prefix = ''): URLSearchParams {
  const params = new URLSearchParams();
  const append = (item: unknown, key: string) => {
    if (Array.isArray(item)) {
      params.append(`${key}__x_countz_`, String(item.length));
      item.forEach((child, index) => {
        const childKey = `${key}${index === 0 ? '' : `_${index}`}`;
        if (child !== null && typeof child === 'object') {
          params.append(childKey, '1');
          append(child, childKey);
        } else {
          params.append(childKey, String(child));
        }
      });
      return;
    }
    if (item !== null && typeof item === 'object') {
      for (const [name, child] of Object.entries(item)) {
        const childKey = `${key}${key ? '_' : 'd'}${name}`;
        if (Array.isArray(child)) append(child, childKey);
        else if (child !== null && typeof child === 'object') {
          params.append(childKey, '1');
          append(child, childKey);
        } else params.append(childKey, String(child));
      }
      return;
    }
    params.append(key, String(item));
  };
  append(value, prefix);
  return params;
}

export function parseMipcResponse(text: string): unknown {
  let body = text.trim();
  if (body.startsWith('message(') && body.endsWith(');')) body = body.slice(8, -2);
  try {
    return JSON5.parse(body);
  } catch {
    throw new Error('El servidor devolvió una respuesta que no se pudo interpretar.');
  }
}

export const protocolInternals = { md5Latin1, base64Weird, encodeMagic };
