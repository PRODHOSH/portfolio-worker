import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

/** Runs the real Worker on this machine with an empty database of its own, and asks it everything. */
const PORT = 8799,
  URL_ = `http://127.0.0.1:${PORT}`,
  KEY = 'test-password',
  SITE = 'https://prodhosh.me',
  dir = mkdtempSync(join(tmpdir(), 'islands-api-'));
let dev;
const id = (n) => n.toString(16).padStart(32, '0');
const print = async (s) =>
  Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
    .toString('hex')
    .slice(0, 32);
const ask = async (path, body, o = {}) => {
  const r = await fetch(URL_ + path, {
    method: o.method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...o.headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: r.status, headers: r.headers, json: await r.json().catch(() => null) };
};
const asOwner = { headers: { authorization: `Bearer ${KEY}` } };

before(async () => {
  const w = ['wrangler'],
    env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
  execFileSync('npx', [...w, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', dir], { env, stdio: 'ignore' });
  dev = spawn(
    'npx',
    [
      ...w,
      'dev',
      '--port',
      String(PORT),
      '--persist-to',
      dir,
      '--var',
      `ADMIN_PASSWORD:${KEY}`,
      '--var',
      'SALT:test',
      '--var',
      `ORIGINS:${SITE}`,
    ],
    {
      env,
      stdio: 'ignore',
      detached: true,
    },
  );
  for (let i = 0; i < 120; i++) {
    if (
      await fetch(URL_).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('The Worker did not start');
});
after(() => {
  if (dev?.pid) process.kill(-dev.pid);
  rmSync(dir, { recursive: true, force: true });
});

test('a note stays hidden until the owner shows it', async () => {
  const n = { place: 'moon', text: '  Hello\n from   <b>up here</b> ', name: 'Asha', me: id(1) };
  assert.equal((await ask('/v1/notes', n)).status, 201);
  assert.equal((await ask('/v1/notes', n)).status, 201, 'sending it twice is fine');
  assert.deepEqual((await ask('/v1/notes?place=moon')).json.notes, []);
  const { list } = (await ask('/v1/admin/notes', undefined, asOwner)).json;
  assert.equal(list.length, 1, 'and it is kept once');
  assert.equal(list[0].text, 'Hello from <b>up here</b>');
  assert.equal((await ask('/v1/admin/notes', { id: list[0].id, act: 'show' }, asOwner)).json.ok, true);
  const seen = (await ask('/v1/notes?place=moon')).json.notes;
  assert.equal(seen.length, 1);
  assert.deepEqual(Object.keys(seen[0]).sort(), ['at', 'id', 'name', 'text'], 'nothing about the visitor gets out');
  await ask('/v1/admin/notes', { id: list[0].id, act: 'delete' }, asOwner);
  assert.deepEqual((await ask('/v1/notes?place=moon')).json.notes, []);
});
test('bad notes are refused', async () => {
  const ok = { place: 'sea', text: 'fine', name: '', me: id(2) };
  for (const [o, s] of [
    [{ place: 'pub' }, 404],
    [{ text: '' }, 400],
    [{ text: 'x'.repeat(121) }, 400],
    [{ text: 42 }, 400],
    [{ text: 'buy at spam.com' }, 400],
    [{ text: 'https://spam' }, 400],
    [{ name: 'n'.repeat(17) }, 400],
    [{ me: 'me' }, 400],
    [{ me: undefined }, 400],
  ])
    assert.equal((await ask('/v1/notes', { ...ok, ...o })).status, s, JSON.stringify(o));
  assert.equal((await ask('/v1/notes', '{nope')).status, 400);
  assert.equal((await ask('/v1/notes', '[]')).status, 400);
  assert.equal((await ask('/v1/notes', 'x'.repeat(5000))).status, 413);
  assert.equal((await ask('/v1/notes?place=' + encodeURIComponent("' OR 1=1 --"))).status, 404);
});
test('the board keeps the best score, lowest first for times', async () => {
  for (let i = 0; i < 13; i++)
    assert.equal(
      (await ask('/v1/scores', { race: 'moon', score: 90_000 - i * 1000, name: `P${i}`, me: id(100 + i) })).status,
      201,
    );
  const b = (await ask('/v1/scores', { race: 'moon', score: 95_000, name: 'Slow', me: id(50) })).json;
  assert.equal(b.rows.length, 10);
  assert.equal(b.rows[0].score, 78_000);
  assert.deepEqual([b.rank, b.total], [14, 14]);
  const up = (await ask('/v1/scores', { race: 'moon', score: 70_000, name: 'Fast', me: id(50) })).json;
  assert.equal(up.rank, 1);
  assert.equal(up.rows[0].me, true);
  assert.equal(up.rows[0].who, undefined);
  const worse = (await ask('/v1/scores', { race: 'moon', score: 80_000, name: 'Renamed', me: id(50) })).json;
  assert.deepEqual([worse.rows[0].score, worse.rows[0].name, worse.total], [70_000, 'Renamed', 14]);
  assert.equal((await ask(`/v1/scores?race=moon&me=${await print(id(50))}`)).json.rank, 1);
  assert.equal((await ask('/v1/scores?race=moon')).json.rank, null);
});
test('highest first where more is better, and the first of two equals wins', async () => {
  await ask('/v1/scores', { race: 'jupiter', score: 20, name: 'A', me: id(7) });
  await new Promise((r) => setTimeout(r, 5));
  await ask('/v1/scores', { race: 'jupiter', score: 20, name: 'B', me: id(8) });
  const b = (await ask('/v1/scores', { race: 'jupiter', score: 30, name: 'C', me: id(9) })).json;
  assert.deepEqual(
    b.rows.map((r) => r.name),
    ['C', 'A', 'B'],
  );
  assert.equal((await ask('/v1/scores', { race: 'jupiter', score: 20, name: 'B', me: id(8) })).json.rank, 3);
});
test('impossible scores and rude names are refused', async () => {
  const ok = { race: 'moon', score: 80_000, name: 'Nightowl', me: id(3) };
  assert.equal((await ask('/v1/scores', ok)).status, 201);
  for (const [o, s] of [
    [{ score: 1000 }, 400],
    [{ score: -1 }, 400],
    [{ score: 80_000.5 }, 400],
    [{ score: '80000' }, 400],
    [{ score: 1e12 }, 400],
    [{ race: 'pub' }, 404],
    [{ race: '__proto__' }, 404],
    [{ name: 'F u c k' }, 400],
    [{ name: 'sh1ttt' }, 400],
    [{ name: 'spam.com' }, 400],
  ])
    assert.equal((await ask('/v1/scores', { ...ok, ...o })).status, s, JSON.stringify(o));
});
test('only the owner gets into the admin page', async () => {
  for (const h of [{}, { authorization: 'Bearer ' }, { authorization: 'Bearer nope' }])
    assert.equal((await ask('/v1/admin/notes', undefined, { headers: h })).status, 401);
  const r = await fetch(`${URL_}/admin`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'nonce-/);
});
test('only the site may use it from a browser', async () => {
  const yes = await ask('/v1/notes?place=sea', undefined, { headers: { origin: SITE } }),
    no = await ask('/v1/notes?place=sea', undefined, { headers: { origin: 'https://evil.example' } });
  assert.equal(yes.headers.get('access-control-allow-origin'), SITE);
  assert.equal(no.headers.get('access-control-allow-origin'), null);
  assert.equal(
    (await ask('/v1/notes', { place: 'sea', text: 'hey', me: id(4) }, { headers: { origin: 'https://evil.example' } })).status,
    403,
  );
  assert.equal((await ask('/v1/scores', undefined, { method: 'OPTIONS', headers: { origin: SITE } })).status, 204);
  assert.equal((await ask('/v1/scores', undefined, { method: 'DELETE' })).status, 405);
});
test('somebody who does not stop is stopped', async () => {
  let s = 0;
  for (let i = 0; i < 16 && s !== 429; i++)
    s = (await ask('/v1/notes', { place: 'mars', text: `note ${i}`, me: id(200 + i) })).status;
  assert.equal(s, 429);
});
// last, because it locks this address out
test('guessing the password is stopped, even with the right one', async () => {
  const guess = (p) => ask('/v1/admin/notes', undefined, { headers: { authorization: `Bearer ${p}` } });
  let n = 0;
  while ((await guess(`wrong-${n}`)).status === 401 && n < 40) n++;
  assert.ok(n > 0 && n <= 20, `${n} guesses`);
  assert.equal((await guess(KEY)).status, 429);
});
