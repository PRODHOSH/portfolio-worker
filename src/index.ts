import { adminPage } from './admin';
import { PLACES, RACES, type Race } from './races';
import { line, linked, rude } from './text';

/** Notes and leaderboards for prodhosh.me. Two public tables, one owner, no accounts and no personal data. */
interface Env {
  DB: D1Database;
  /** Sites that may call this, comma separated. */
  ORIGINS: string;
  /** Secret: what the owner types to read and approve notes. */
  ADMIN_PASSWORD: string;
  /** Secret: mixed into the hashes used for counting requests. */
  SALT: string;
}
class Oops extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const DAY = 86_400_000,
  TOP = 10,
  /** Per address and day. For the password: wrong guesses. */
  MAX = { note: 12, score: 400, password: 20 },
  /** Notes nobody has read yet. Past this, somebody is flooding. */
  WAITING = 400;

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const digest = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
const print = async (s: string) => hex(await digest(s)).slice(0, 32);

/** Count this against today's limit. The address itself is never stored. */
async function count(env: Env, ctx: ExecutionContext, req: Request, what: keyof typeof MAX, look = false) {
  if (!env.SALT) throw new Oops(503, 'Not set up yet');
  const day = Math.floor(Date.now() / DAY),
    ip = req.headers.get('cf-connecting-ip') ?? 'local',
    // one house usually has a whole /64 of v6 addresses
    net = ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip,
    key = await print(`${env.SALT}|${day}|${what}|${net}`);
  if (look) {
    // only see whether the limit was reached already
    const n = await env.DB.prepare('SELECT n FROM hits WHERE day = ? AND key = ?').bind(day, key).first<number>('n');
    if ((n ?? 0) >= MAX[what]) throw new Oops(429, 'Too many wrong tries. Come back tomorrow');
    return;
  }
  const r = await env.DB.prepare(
    'INSERT INTO hits (day, key, n) VALUES (?1, ?2, 1) ON CONFLICT DO UPDATE SET n = n + 1 RETURNING n',
  )
    .bind(day, key)
    .first<{ n: number }>();
  if (r?.n === 1) ctx.waitUntil(env.DB.prepare('DELETE FROM hits WHERE day < ?').bind(day).run());
  if ((r?.n ?? 0) > MAX[what]) throw new Oops(429, 'That is enough for today. Come back tomorrow');
}
async function body(req: Request): Promise<Record<string, unknown>> {
  if (!req.headers.get('content-type')?.startsWith('application/json')) throw new Oops(415, 'Send JSON');
  if (+(req.headers.get('content-length') ?? 0) > 4096) throw new Oops(413, 'Too long');
  const t = await req.text();
  if (t.length > 4096) throw new Oops(413, 'Too long');
  try {
    const j: unknown = JSON.parse(t);
    if (j && typeof j === 'object' && !Array.isArray(j)) return j as Record<string, unknown>;
  } catch {
    // answered below
  }
  throw new Oops(400, 'That is not valid JSON');
}
/** Visitors are known by the fingerprint of a random number their browser made up. */
const visitor = (me: unknown) => {
  if (typeof me !== 'string' || !/^[0-9a-f]{32}$/.test(me)) throw new Oops(400, 'Missing visitor number');
  return print(me);
};

/* ---------- notes ---------- */
async function readNotes(env: Env, place: string) {
  if (!PLACES.has(place)) throw new Oops(404, 'No such place');
  const r = await env.DB.prepare('SELECT id, text, name, at FROM notes WHERE ok = 1 AND place = ? ORDER BY at DESC LIMIT 40')
    .bind(place)
    .all();
  return { notes: r.results };
}
async function addNote(env: Env, ctx: ExecutionContext, req: Request) {
  const b = await body(req),
    place = String(b.place),
    text = line(b.text, 120),
    name = line(b.name ?? '', 16);
  if (!PLACES.has(place)) throw new Oops(404, 'No such place');
  if (!text || [...text].length < 2) throw new Oops(400, 'Write between 2 and 120 characters');
  if (name === null) throw new Oops(400, 'That name is too long');
  if (linked(`${text} ${name}`)) throw new Oops(400, 'Links are not allowed in notes');
  const who = await visitor(b.me);
  await count(env, ctx, req, 'note');
  const r = await env.DB.prepare(
    'INSERT INTO notes (place, text, name, who, at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT COUNT(*) FROM notes WHERE ok = 0) < ?6 ON CONFLICT DO NOTHING',
  )
    .bind(place, text, name, who, Date.now(), WAITING)
    .run();
  if (!r.meta.changes) {
    const same = await env.DB.prepare('SELECT 1 FROM notes WHERE who = ? AND place = ? AND text = ?')
      .bind(who, place, text)
      .first();
    if (!same) throw new Oops(429, 'The post office is full. Try again in a few days');
  }
  return { ok: true };
}

/* ---------- leaderboards ---------- */
const raceOf = (id: unknown): Race => {
  const r = RACES.get(String(id));
  if (!r) throw new Oops(404, 'No such race');
  return r;
};
async function board(env: Env, id: string, who: string | null) {
  const { low } = raceOf(id),
    dir = low ? 'ASC' : 'DESC',
    [top, all, mine] = await env.DB.batch<{ who: string; name: string; score: number; at: number; n: number }>([
      env.DB.prepare(`SELECT who, name, score, at FROM scores WHERE race = ? ORDER BY score ${dir}, at ASC LIMIT ${TOP}`).bind(
        id,
      ),
      env.DB.prepare('SELECT COUNT(*) AS n FROM scores WHERE race = ?').bind(id),
      env.DB.prepare(
        `SELECT (SELECT COUNT(*) FROM scores o WHERE o.race = s.race AND (o.score ${low ? '<' : '>'} s.score OR (o.score = s.score AND o.at < s.at))) + 1 AS n
         FROM scores s WHERE s.race = ? AND s.who = ?`,
      ).bind(id, who ?? ''),
    ]);
  return {
    rows: top!.results.map(({ who: w, name, score, at }) => ({ name, score, at, ...(w === who ? { me: true } : {}) })),
    rank: mine!.results[0]?.n ?? null,
    total: all!.results[0]?.n ?? 0,
  };
}
async function addScore(env: Env, ctx: ExecutionContext, req: Request) {
  const b = await body(req),
    id = String(b.race),
    r = raceOf(id),
    name = line(b.name ?? '', 16),
    score = b.score;
  if (typeof score !== 'number' || !Number.isInteger(score) || score < r.min || score > r.max)
    throw new Oops(400, 'That score is not possible');
  if (name === null) throw new Oops(400, 'That name is too long');
  if (linked(name) || rude(name)) throw new Oops(400, 'Please pick another name');
  const who = await visitor(b.me);
  await count(env, ctx, req, 'score');
  // a worse score never replaces a better one, but a new name always counts
  const better = r.low ? 'excluded.score < scores.score' : 'excluded.score > scores.score';
  await env.DB.prepare(
    `INSERT INTO scores (race, who, name, score, at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT DO UPDATE SET name = excluded.name,
       at = CASE WHEN ${better} THEN excluded.at ELSE scores.at END,
       score = CASE WHEN ${better} THEN excluded.score ELSE scores.score END`,
  )
    .bind(id, who, name, score, Date.now())
    .run();
  return board(env, id, who);
}

/* ---------- the owner ---------- */
async function owner(env: Env, ctx: ExecutionContext, req: Request, url: URL) {
  const given = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 10)
    throw new Oops(503, 'Set ADMIN_PASSWORD first, at least 10 characters');
  // after too many wrong guesses even the right one has to wait, or guessing could go on for ever
  await count(env, ctx, req, 'password', true);
  const same = crypto.subtle.timingSafeEqual(await digest(given), await digest(env.ADMIN_PASSWORD));
  if (!same) {
    if (given) await count(env, ctx, req, 'password');
    throw new Oops(401, 'Wrong password');
  }
  const at = `${req.method} ${url.pathname}`;
  if (at === 'GET /v1/admin/notes') {
    const ok = url.searchParams.get('show') === 'shown' ? 1 : 0;
    return {
      list: (
        await env.DB.prepare('SELECT id, place, text, name, at FROM notes WHERE ok = ? ORDER BY at DESC LIMIT 200').bind(ok).all()
      ).results,
    };
  }
  if (at === 'GET /v1/admin/scores')
    return {
      list: (await env.DB.prepare('SELECT race, who, name, score, at FROM scores ORDER BY at DESC LIMIT 200').all()).results,
    };
  if (at === 'POST /v1/admin/notes') {
    const { id, act } = await body(req);
    if (!Number.isInteger(id)) throw new Oops(400, 'Which note?');
    const sql =
      act === 'show'
        ? 'UPDATE notes SET ok = 1 WHERE id = ?'
        : act === 'hide'
          ? 'UPDATE notes SET ok = 0 WHERE id = ?'
          : act === 'delete'
            ? 'DELETE FROM notes WHERE id = ?'
            : '';
    if (!sql) throw new Oops(400, 'Do what with it?');
    return { ok: (await env.DB.prepare(sql).bind(id).run()).meta.changes > 0 };
  }
  if (at === 'POST /v1/admin/scores') {
    const { race, who } = await body(req);
    return {
      ok:
        (await env.DB.prepare('DELETE FROM scores WHERE race = ? AND who = ?').bind(String(race), String(who)).run()).meta
          .changes > 0,
    };
  }
  throw new Oops(404, 'Nothing here');
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url),
      from = req.headers.get('origin'),
      known = !!from && (env.ORIGINS ?? '').split(',').some((o) => o.trim() === from),
      base: Record<string, string> = {
        vary: 'Origin',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        ...(known ? { 'access-control-allow-origin': from } : {}),
      },
      json = (o: unknown, status = 200, cache = 'no-store') =>
        Response.json(o, {
          status,
          headers: { ...base, 'cache-control': cache, 'content-security-policy': "default-src 'none'" },
        });
    try {
      if (req.method === 'OPTIONS')
        return new Response(null, {
          status: 204,
          headers: {
            ...base,
            'access-control-allow-methods': 'GET, POST',
            'access-control-allow-headers': 'content-type',
            'access-control-max-age': '86400',
          },
        });
      if (req.method !== 'GET' && req.method !== 'POST') throw new Oops(405, 'Only GET and POST');
      if (req.method === 'POST' && from && !known && from !== url.origin) throw new Oops(403, 'Not from there');
      if (url.pathname.startsWith('/v1/admin/')) return json(await owner(env, ctx, req, url));
      switch (`${req.method} ${url.pathname}`) {
        case 'GET /v1/notes':
          return json(await readNotes(env, url.searchParams.get('place') ?? ''), 200, 'public, max-age=60');
        case 'POST /v1/notes':
          return json(await addNote(env, ctx, req), 201);
        case 'GET /v1/scores': {
          const me = url.searchParams.get('me');
          return json(await board(env, url.searchParams.get('race') ?? '', me && /^[0-9a-f]{32}$/.test(me) ? me : null));
        }
        case 'POST /v1/scores':
          return json(await addScore(env, ctx, req), 201);
        case 'GET /admin': {
          const nonce = crypto.randomUUID().replaceAll('-', '');
          return new Response(adminPage(nonce), {
            headers: {
              ...base,
              'content-type': 'text/html; charset=utf-8',
              'cache-control': 'no-store',
              'x-robots-tag': 'noindex',
              'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
            },
          });
        }
        case 'GET /':
          return json({ ok: true });
      }
      throw new Oops(404, 'Nothing here');
    } catch (e) {
      if (e instanceof Oops) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something broke on our side' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
