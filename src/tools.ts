/** What the public routes and the admin routes share. */
export interface Env {
  DB: D1Database;
  /** Sites that may call this, comma separated. */
  ORIGINS: string;
  /** Secret: mixed into the hashes used for counting requests. */
  SALT: string;
  /** Secrets: the two things needed to sign in to /admin. `npm run password` sets both. */
  ADMIN_PASSWORD: string;
  ADMIN_TOTP: string;
  /** Turnstile. The key is public and goes to the browser, the secret stays here. Without both there is no check. */
  TURNSTILE_KEY?: string;
  TURNSTILE_SECRET?: string;
  /** Cloudflare's own limiters. They answer before the database is touched. */
  BURST: RateLimit;
  LOGIN: RateLimit;
}
export class Oops extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export const DAY = 86_400_000,
  today = () => Math.floor(Date.now() / DAY);
/** Per address and day. For login: tries without a success. */
const MAX = { note: 12, score: 400, login: 10 };

export const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const digest = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
export const print = async (s: string) => hex(await digest(s)).slice(0, 32);

/** One house usually has a whole /64 of v6 addresses. */
export const netOf = (req: Request) => {
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
};
const keyOf = (env: Env, req: Request, what: string) => print(`${env.SALT}|${today()}|${what}|${netOf(req)}`);

/** Count this against today's limit. The address itself is never stored, and past the limit nothing is written. */
export async function count(env: Env, ctx: ExecutionContext, req: Request, what: keyof typeof MAX) {
  if (!env.SALT) throw new Oops(503, 'Not set up yet');
  const r = await env.DB.prepare(
    'INSERT INTO hits (day, key, n) VALUES (?1, ?2, 1) ON CONFLICT DO UPDATE SET n = n + 1 WHERE n < ?3 RETURNING n',
  )
    .bind(today(), await keyOf(env, req, what), MAX[what])
    .first<{ n: number }>();
  if (!r) throw new Oops(429, 'That is enough for today. Come back tomorrow');
  if (r.n === 1) ctx.waitUntil(env.DB.prepare('DELETE FROM hits WHERE day < ?').bind(today()).run());
}
export const forget = async (env: Env, req: Request, what: keyof typeof MAX) =>
  env.DB.prepare('DELETE FROM hits WHERE day = ? AND key = ?').bind(today(), await keyOf(env, req, what));

export async function body(req: Request, max = 4096): Promise<Record<string, unknown>> {
  if (!req.headers.get('content-type')?.startsWith('application/json')) throw new Oops(415, 'Send JSON');
  if (+(req.headers.get('content-length') ?? 0) > max) throw new Oops(413, 'Too long');
  const t = await req.text();
  if (t.length > max) throw new Oops(413, 'Too long');
  try {
    const j: unknown = JSON.parse(t);
    if (j && typeof j === 'object' && !Array.isArray(j)) return j as Record<string, unknown>;
  } catch {
    // answered below
  }
  throw new Oops(400, 'That is not valid JSON');
}
