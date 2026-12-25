/** The six digits an authenticator app shows: RFC 6238 with SHA-1 and 30 seconds, which is what Google Authenticator reads. */
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',
  STEP = 30_000;

export function toBase32(bytes: Uint8Array): string {
  let out = '',
    bits = 0,
    v = 0;
  for (const b of bytes) {
    v = (v << 8) | b;
    for (bits += 8; bits >= 5; bits -= 5) out += ABC[(v >>> (bits - 5)) & 31];
    v &= (1 << bits) - 1;
  }
  return bits ? out + ABC[(v << (5 - bits)) & 31] : out;
}
function fromBase32(s: string): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  let bits = 0,
    v = 0;
  for (const c of s.toUpperCase().replace(/[\s=-]/g, '')) {
    const i = ABC.indexOf(c);
    if (i < 0) throw new Error('Not base32');
    v = (v << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((v >>> bits) & 255);
      v &= (1 << bits) - 1;
    }
  }
  return new Uint8Array(out);
}
export async function codeAt(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', fromBase32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']),
    msg = new DataView(new ArrayBuffer(8));
  msg.setBigUint64(0, BigInt(step));
  const mac = new DataView(await crypto.subtle.sign('HMAC', key, msg.buffer)),
    at = mac.getUint8(19) & 15;
  return String((mac.getUint32(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** The moment a code belongs to, or 0 when it is wrong. A phone may be half a minute early or late. */
export async function checkCode(secret: string, code: string, now = Date.now()): Promise<number> {
  const step = Math.floor(now / STEP);
  let hit = 0;
  for (const s of [step - 1, step, step + 1]) {
    const c = await codeAt(secret, s);
    let off = c.length ^ code.length;
    for (let i = 0; i < c.length; i++) off |= c.charCodeAt(i) ^ code.charCodeAt(i);
    if (!off) hit = s;
  }
  return hit;
}
