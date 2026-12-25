import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { codeAt } from '../src/totp.ts';
import { passes } from '../src/verdict.ts';

/** Turnstile, with Cloudflare's own test secrets: one always says yes, one always no, one "already used". Needs the internet. */
const PASSWORD = 'test-password',
  TOTP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
  SITE = 'https://prodhosh.me',
  KEY = '1x00000000000000000000AA',
  TOKEN = 'XXXX.DUMMY.TOKEN.XXXX',
  env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
const started = [];
async function start(port, secret) {
  const dir = mkdtempSync(join(tmpdir(), 'islands-human-'));
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', dir], { env, stdio: 'ignore' });
  const vars = {
    ADMIN_PASSWORD: PASSWORD,
    ADMIN_TOTP: TOTP,
    SALT: 'test',
    ORIGINS: SITE,
    TURNSTILE_KEY: KEY,
    TURNSTILE_SECRET: secret,
  };
  const p = spawn(
    'npx',
    [
      'wrangler',
      'dev',
      '--port',
      String(port),
      '--persist-to',
      dir,
      ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
    ],
    { env, stdio: 'ignore', detached: true },
  );
  started.push([p, dir]);
  for (let i = 0; i < 160; i++) {
    const up = await fetch(`http://127.0.0.1:${port}`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('The Worker did not start');
}
const YES = 8801,
  NO = 8802,
  USED = 8803;
before(() =>
  Promise.all([
    start(YES, '1x0000000000000000000000000000000AA'),
    start(NO, '2x0000000000000000000000000000000AA'),
    start(USED, '3x0000000000000000000000000000000AA'),
  ]),
);
after(() => {
  for (const [p, dir] of started) {
    process.kill(-p.pid);
    rmSync(dir, { recursive: true, force: true });
  }
});
const post = async (port, path, body, origin) => {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });
  return { status: r.status, error: (await r.json()).error };
};
const note = (port, human) => post(port, '/v1/notes', { place: 'sea', text: 'hello there', me: 'a'.repeat(32), human }, SITE);
const login = async (port, human) =>
  post(
    port,
    '/v1/admin/login',
    { password: PASSWORD, code: await codeAt(TOTP, Math.floor(Date.now() / 30_000)), human },
    `http://127.0.0.1:${port}`,
  );

test('a token only counts for its own page and its own purpose', () => {
  const real = '0x4AAAAAAAsecretsecretsecret',
    good = { success: true, action: 'note', hostname: 'prodhosh.me' };
  assert.equal(passes(good, 'note', ['prodhosh.me'], real), true);
  assert.equal(passes(good, 'login', ['prodhosh.me'], real), false);
  assert.equal(passes({ ...good, hostname: 'evil.example' }, 'note', ['prodhosh.me'], real), false);
  assert.equal(passes({ ...good, success: false }, 'note', ['prodhosh.me'], real), false);
  assert.equal(passes({ success: true }, 'note', ['prodhosh.me'], real), false);
  assert.equal(passes({}, 'note', ['prodhosh.me'], real), false);
});
test('the browser gets the public key and never the secret', async () => {
  const t = await (await fetch(`http://127.0.0.1:${YES}/v1/check`)).text();
  assert.deepEqual(JSON.parse(t), { key: KEY });
});
test('no token, no note and no sign-in, even with the right password and code', async () => {
  for (const bad of [undefined, '', 7, 'x'.repeat(2049)]) assert.equal((await note(YES, bad)).status, 403);
  assert.equal((await login(YES)).status, 403);
});
test('Cloudflare has the last word', async () => {
  assert.equal((await note(YES, TOKEN)).status, 201);
  assert.equal((await login(YES, TOKEN)).status, 200);
  for (const port of [NO, USED]) {
    assert.equal((await note(port, TOKEN)).status, 403);
    assert.equal((await login(port, TOKEN)).status, 403);
  }
});
test('robots do not use up the ten sign-in tries', async () => {
  for (let i = 0; i < 12; i++) assert.equal((await login(YES)).status, 403);
  assert.equal(
    (await post(YES, '/v1/admin/login', { password: 'x', code: '1', human: TOKEN }, `http://127.0.0.1:${YES}`)).status,
    401,
  );
});
