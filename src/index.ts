import { admin } from './admin';
import { guarded, human } from './human';
import { PLACES, RACES, type Race } from './races';
import { line, linked, rude } from './text';
import { body, count, netOf, Oops, print, type Env } from './tools';

/** Notes and leaderboards for prodhosh.me. Two public tables, one owner, no visitor accounts and no personal data. */
const TOP = 10,
  /** Notes nobody has read yet. Past this, somebody is flooding. */
  WAITING = 400;

const originsOf = (env: Env) =>
  (env.ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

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
  await human(
    env,
    b.human,
    'note',
    originsOf(env).map((o) => new URL(o).hostname),
  );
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

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url),
      from = req.headers.get('origin'),
      known = !!from && originsOf(env).includes(from),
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
      if (!(await env.BURST.limit({ key: netOf(req) })).success) throw new Oops(429, 'Too fast. Wait a minute');
      if (url.pathname.startsWith('/v1/admin/')) {
        delete base['access-control-allow-origin']; // not even the website gets to read these
        const { data, cookie } = await admin(env, ctx, req, url);
        if (cookie) base['set-cookie'] = cookie;
        return json(data);
      }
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
        // the public Turnstile key, or null while it is switched off
        case 'GET /v1/check':
          return json({ key: guarded(env) ? env.TURNSTILE_KEY : null }, 200, 'public, max-age=300');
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
