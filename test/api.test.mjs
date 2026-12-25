import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { checkCode, codeAt, toBase32 } from '../src/totp.ts';

/** Runs the real Worker on this machine with an empty database of its own, and asks it everything. */
const PORT = 8799,
  URL_ = `http://127.0.0.1:${PORT}`,
  PASSWORD = 'test-password',
  TOTP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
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
const asOwner = { headers: { origin: URL_, cookie: '' } };
const code = (off = 0) => codeAt(TOTP, Math.floor(Date.now() / 30_000) + off);
const login = async (password, c, headers = { origin: URL_ }) => ask('/v1/admin/login', { password, code: c }, { headers });
const cookieOf = (r) => r.headers.get('set-cookie')?.split(';')[0];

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
      `ADMIN_PASSWORD:${PASSWORD}`,
      '--var',
      `ADMIN_TOTP:${TOTP}`,
      '--var',
      'SALT:test',
      '--var',
      'TURNSTILE_SECRET:',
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

test('authenticator codes match the published examples', async () => {
  const secret = toBase32(new TextEncoder().encode('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  for (const [seconds, want] of [
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ]) {
    assert.equal(await codeAt(secret, Math.floor(seconds / 30)), want);
    assert.ok(await checkCode(secret, want, seconds * 1000 + 30_000), 'half a minute late is fine');
    assert.equal(await checkCode(secret, want, seconds * 1000 + 90_000), 0, 'later is not');
  }
});
test('signing in takes both the password and the code, and a code works once', async () => {
  const good = await code(-1);
  assert.equal((await login('wrong-password', good)).status, 401);
  assert.equal((await login(PASSWORD, '000000' === good ? '111111' : '000000')).status, 401);
  assert.equal((await login(PASSWORD, '')).status, 401);
  assert.equal((await login(PASSWORD, good, {})).status, 403, 'no origin');
  assert.equal((await login(PASSWORD, good, { origin: SITE })).status, 403, 'another origin');
  const r = await login(PASSWORD, good);
  assert.equal(r.status, 200);
  assert.match(
    r.headers.get('set-cookie'),
    /^__Host-admin=[0-9a-f]{64}; Path=\/; Max-Age=43200; Secure; HttpOnly; SameSite=Strict$/,
  );
  assert.equal((await login(PASSWORD, good)).status, 401, 'the same code again');
  asOwner.headers.cookie = cookieOf(r);
  const all = (await ask('/v1/admin/all', undefined, asOwner)).json;
  assert.equal(all.sums.wrong, 3);
  assert.equal(all.sessions.length, 1);
  assert.equal(all.sessions[0].here, 1);
  assert.equal(all.races.length, 14);
});
test('a note stays hidden until the owner shows it', async () => {
  const n = { place: 'moon', text: '  Hello\n from   <b>up here</b> ', name: 'Asha', me: id(1) };
  assert.equal((await ask('/v1/notes', n)).status, 201);
  assert.equal((await ask('/v1/notes', n)).status, 201, 'sending it twice is fine');
  assert.deepEqual((await ask('/v1/notes?place=moon')).json.notes, []);
  const list = (await ask('/v1/admin/all', undefined, asOwner)).json.waiting;
  assert.equal(list.length, 1, 'and it is kept once');
  assert.equal(list[0].text, 'Hello from <b>up here</b>');
  assert.equal((await ask('/v1/admin/notes', { ids: [list[0].id], act: 'show' }, asOwner)).json.changed, 1);
  const seen = (await ask('/v1/notes?place=moon')).json.notes;
  assert.equal(seen.length, 1);
  assert.deepEqual(Object.keys(seen[0]).sort(), ['at', 'id', 'name', 'text'], 'nothing about the visitor gets out');
  await ask('/v1/admin/notes', { ids: [list[0].id], act: 'delete' }, asOwner);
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
test('nobody else gets into the admin page', async () => {
  for (const cookie of ['', '__Host-admin=', `__Host-admin=${'0'.repeat(64)}`, 'x=1'])
    for (const [path, b] of [
      ['all'],
      ['notes', { ids: [1], act: 'delete' }],
      ['scores', { race: 'moon', who: 'x' }],
      ['logout', { all: true }],
    ])
      assert.equal((await ask(`/v1/admin/${path}`, b, { headers: { origin: URL_, cookie } })).status, 401, path);
  // a signed-in browser that is tricked by another site
  for (const origin of [SITE, 'https://evil.example', 'null'])
    assert.equal(
      (await ask('/v1/admin/notes', { ids: [1], act: 'delete' }, { headers: { ...asOwner.headers, origin } })).status,
      403,
    );
  const read = await ask('/v1/admin/all', undefined, { headers: { ...asOwner.headers, origin: SITE } });
  assert.equal(read.headers.get('access-control-allow-origin'), null, 'the website cannot read it');
  assert.equal((await ask('/v1/admin/notes', { ids: [1], act: 'constructor' }, asOwner)).status, 400);
  assert.equal((await ask('/v1/admin/notes', { ids: ['1 OR 1=1'], act: 'delete' }, asOwner)).status, 400);
  const page = await fetch(`${URL_}/admin`);
  assert.equal(page.status, 200);
  assert.match(
    page.headers.get('content-security-policy'),
    /default-src 'none'; script-src 'self' https:\/\/challenges\.cloudflare\.com;.*frame-ancestors 'none'/,
  );
  assert.match(page.headers.get('x-robots-tag'), /noindex/);
});
test('signing out ends the session, here or everywhere', async () => {
  const second = { headers: { origin: URL_, cookie: cookieOf(await login(PASSWORD, await code())) } },
    is = async (o) => (await ask('/v1/admin/all', undefined, o)).status;
  assert.equal(await is(second), 200);
  assert.equal((await ask('/v1/admin/logout', {}, second)).status, 200);
  assert.equal(await is(second), 401);
  assert.equal(await is(asOwner), 200);
  assert.equal((await ask('/v1/admin/logout', { all: true }, asOwner)).status, 200);
  assert.equal(await is(asOwner), 401);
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
// the last two lock this address out
test('guessing is stopped, even with the right password and code', async () => {
  const tries = await Promise.all(Array.from({ length: 14 }, (_, i) => login(`wrong-${i}`, '123456')));
  assert.equal(tries.filter((r) => r.status === 401).length, 10, 'all at once does not help');
  assert.equal(tries.filter((r) => r.status === 429).length, 4);
  assert.equal((await login(PASSWORD, await code(1))).status, 429);
});
test('a flood is turned away', async () => {
  const all = await Promise.all(Array.from({ length: 150 }, () => ask('/v1/notes?place=sea')));
  assert.ok(all.some((r) => r.status === 429));
});
