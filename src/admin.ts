import { human } from './human';
import { RACES } from './races';
import { body, count, digest, forget, hex, netOf, Oops, today, type Env } from './tools';
import { checkCode } from './totp';

/**
 * The owner's side: sign in with a password and a code from an authenticator app, then read notes and tidy the boards.
 * The page itself is public/admin.html and holds no data.
 */
const HOURS = 12,
  COOKIE = '__Host-admin';
type Answer = { data: unknown; cookie?: string };

const same = async (a: string, b: string) => crypto.subtle.timingSafeEqual(await digest(a), await digest(b));
/** A session is stored as this hash. The secrets are part of it, so changing either one signs everybody out. */
const idOf = async (env: Env, token: string) => hex(await digest(`${token}|${env.ADMIN_PASSWORD}|${env.ADMIN_TOTP}`));
const cookie = (token: string, seconds: number) =>
  `${COOKIE}=${token}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`;
const tokenOf = (req: Request) =>
  req.headers.get('cookie')?.match(new RegExp(`(?:^|; )${COOKIE}=([0-9a-f]{64})(?:;|$)`))?.[1] ?? '';

async function login(env: Env, ctx: ExecutionContext, req: Request): Promise<Answer> {
  if (!env.ADMIN_TOTP || (env.ADMIN_PASSWORD ?? '').length < 10) throw new Oops(503, 'Not set up yet. Run npm run password');
  if (!(await env.LOGIN.limit({ key: netOf(req) })).success) throw new Oops(429, 'Too fast. Wait a minute');
  const b = await body(req);
  await human(env, b.human, 'login', [new URL(req.url).hostname]);
  // counted before it is checked, so that many tries at once cannot slip through
  await count(env, ctx, req, 'login');
  const right = await same(String(b.password ?? ''), env.ADMIN_PASSWORD),
    step = await checkCode(env.ADMIN_TOTP, String(b.code ?? '').replace(/\s/g, ''));
  if (!right || !step) {
    await env.DB.prepare("INSERT INTO hits (day, key, n) VALUES (?, 'wrong', 1) ON CONFLICT DO UPDATE SET n = n + 1")
      .bind(today())
      .run();
    throw new Oops(401, 'Wrong password or code'); // which of the two is nobody's business
  }
  const fresh = await env.DB.prepare(
    "INSERT INTO kept (key, value) VALUES ('step', ?) ON CONFLICT DO UPDATE SET value = excluded.value WHERE excluded.value > value",
  )
    .bind(step)
    .run();
  if (!fresh.meta.changes) throw new Oops(401, 'That code was used already. Wait for the next one');
  const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer),
    now = Date.now(),
    cf = req.cf as { city?: string; country?: string } | undefined;
  await env.DB.batch([
    await forget(env, req, 'login'),
    env.DB.prepare('DELETE FROM sessions WHERE until < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (id, at, until, place) VALUES (?, ?, ?, ?)').bind(
      await idOf(env, token),
      now,
      now + HOURS * 3_600_000,
      [cf?.city, cf?.country].filter(Boolean).join(', '),
    ),
  ]);
  return { data: { ok: true }, cookie: cookie(token, HOURS * 3600) };
}

/** Everything the dashboard shows, in one trip to the database. */
async function everything(env: Env, me: string) {
  const q = (sql: string, ...v: unknown[]) => env.DB.prepare(sql).bind(...v),
    [waiting, shown, scores, sums, sessions] = await env.DB.batch<Record<string, unknown>>([
      q('SELECT id, place, text, name, at FROM notes WHERE ok = 0 ORDER BY at DESC LIMIT 400'),
      q('SELECT id, place, text, name, at FROM notes WHERE ok = 1 ORDER BY at DESC LIMIT 400'),
      q('SELECT race, who, name, score, at FROM scores ORDER BY at DESC LIMIT 1000'),
      q(
        `SELECT (SELECT COUNT(*) FROM notes WHERE ok = 0) AS waiting, (SELECT COUNT(*) FROM notes WHERE ok = 1) AS shown,
         (SELECT COUNT(*) FROM scores) AS scores, (SELECT COUNT(DISTINCT who) FROM scores) AS pilots,
         COALESCE((SELECT n FROM hits WHERE day = ? AND key = 'wrong'), 0) AS wrong`,
        today(),
      ),
      q('SELECT at, place, id = ? AS here FROM sessions WHERE until > ? ORDER BY at DESC', me, Date.now()),
    ]);
  return {
    waiting: waiting!.results,
    shown: shown!.results,
    scores: scores!.results,
    sums: sums!.results[0],
    sessions: sessions!.results,
    races: [...RACES].map(([id, { name, world, unit, low }]) => ({ id, name, world, unit, low })),
  };
}
const NOTE_ACTS: Record<string, string> = {
  show: 'UPDATE notes SET ok = 1',
  hide: 'UPDATE notes SET ok = 0',
  delete: 'DELETE FROM notes',
};

export async function admin(env: Env, ctx: ExecutionContext, req: Request, url: URL): Promise<Answer> {
  // a cookie must never work for a request that another site made
  if (req.method === 'POST' && req.headers.get('origin') !== url.origin) throw new Oops(403, 'Not from there');
  const at = `${req.method} ${url.pathname.slice('/v1/admin/'.length)}`;
  if (at === 'POST login') return login(env, ctx, req);

  const token = tokenOf(req),
    me = token ? await idOf(env, token) : '',
    known = !!me && !!(await env.DB.prepare('SELECT 1 FROM sessions WHERE id = ? AND until > ?').bind(me, Date.now()).first());
  if (!known) throw new Oops(401, 'Sign in first');

  if (at === 'GET all') return { data: await everything(env, me) };
  if (at === 'POST notes') {
    const { ids, act } = await body(req, 16_384),
      sql = Object.hasOwn(NOTE_ACTS, String(act)) ? NOTE_ACTS[String(act)] : '';
    if (!sql) throw new Oops(400, 'Do what with it?');
    if (!Array.isArray(ids) || !ids.length || !ids.every(Number.isInteger)) throw new Oops(400, 'Which note?');
    const r = await env.DB.prepare(`${sql} WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).run();
    return { data: { changed: r.meta.changes } };
  }
  if (at === 'POST scores') {
    const { race, who } = await body(req);
    const r = await env.DB.prepare('DELETE FROM scores WHERE race = ? AND who = ?').bind(String(race), String(who)).run();
    return { data: { changed: r.meta.changes } };
  }
  if (at === 'POST logout') {
    const { all } = await body(req);
    await (
      all === true ? env.DB.prepare('DELETE FROM sessions') : env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(me)
    ).run();
    return { data: { ok: true }, cookie: cookie('', 0) };
  }
  throw new Oops(404, 'Nothing here');
}
