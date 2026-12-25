// The sign-in page and the dashboard. Everything visitors wrote is put in as text, never as HTML.
const $ = (s) => document.querySelector(s),
  REFRESH = 30_000;
let d = null, // what the server said last
  view = 'waiting',
  race = '',
  got = 0;

class Out extends Error {}
async function call(path, body) {
  const r = await fetch(`/v1/admin/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  }).catch(() => {
    throw new Error('No connection. Try again');
  });
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  if (r.status === 401 && path !== 'login') throw new Out();
  throw new Error(j.error || 'That did not work. Try again');
}

/* ---------- small helpers ---------- */
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k !== null && k !== undefined));
  return e;
}
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const words = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function ago(at) {
  const s = (at - Date.now()) / 1000;
  for (const [unit, n] of [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ])
    if (-s >= n) return words.format(Math.round(s / n), unit);
  return 'just now';
}
const time = (at) => el('time', { dateTime: new Date(at).toISOString(), title: new Date(at).toLocaleString() }, ago(at));
const where = (place) => {
  if (place === 'sea') return 'in a bottle in the sea';
  const r = d.races.find((x) => x.id === place);
  return `on ${r ? r.world.replace('The ', 'the ') : place}`;
};
const points = (r, v) => {
  if (r.unit === 'count') return String(v);
  if (r.unit === 'metres') return `${(v / 10).toFixed(v < 10000 ? 1 : 0)} m`;
  return `${Math.floor(v / 60000)}:${(Math.floor((v % 60000) / 10) / 100).toFixed(2).padStart(5, '0')}`;
};
function say(text = '', bad = false) {
  $('#said').textContent = text;
  $('#said').classList.toggle('bad', bad);
}
/** A button that does one thing. The ones that cannot be undone ask first, in place. */
function act(label, cls, run, sure) {
  const b = el('button', { type: 'button', className: `act ${cls}` }, label);
  let t = 0;
  const calm = () => {
    clearTimeout(t);
    t = 0;
    b.textContent = label;
    b.classList.remove('sure');
  };
  b.onclick = async () => {
    if (sure && !t) {
      b.textContent = sure;
      b.classList.add('sure');
      t = setTimeout(calm, 4000);
      return;
    }
    calm();
    b.disabled = true;
    try {
      say(await run());
      await load();
      $('#hello').focus({ preventScroll: true });
    } catch (e) {
      b.disabled = false;
      fail(e);
    }
  };
  return b;
}
const fail = (e) => {
  if (e instanceof Out) door('You were signed out. Please sign in again');
  else say(e.message, true);
};

/* ---------- is this a person? ---------- */
const TURNSTILE = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const STUCK = 'The check for robots did not load. An ad blocker may be stopping it';
let widget = null,
  pass = '';
/** Cloudflare's check, when the worker has it switched on. It shows itself only if it wants a click. */
async function check() {
  if (widget !== null) return again();
  const { key } = await fetch('/v1/check').then((r) => r.json());
  if (!key || widget !== null) return;
  widget = '';
  // this page refuses scripts from anywhere else, so the one exception is spelled out
  const rule = window.trustedTypes?.createPolicy('turnstile', { createScriptURL: () => TURNSTILE });
  await new Promise((done, no) => {
    const s = el('script', { async: true, onload: done, onerror: no });
    s.src = rule ? rule.createScriptURL('') : TURNSTILE;
    document.head.append(s);
  });
  widget = window.turnstile.render('#check', {
    sitekey: key,
    action: 'login',
    theme: 'light',
    size: 'flexible',
    appearance: 'interaction-only',
    callback: (t) => {
      pass = t;
      calm();
    },
    'before-interactive-callback': () => {
      $('#check').classList.add('asks');
      calm();
    },
    'expired-callback': () => (pass = ''),
    'error-callback': () => {
      pass = '';
      $('#no').textContent = STUCK;
      return true;
    },
  });
}
/** Cloudflare tries again by itself. When that helps, the complaint goes away. */
function calm() {
  if ($('#no').textContent === STUCK) $('#no').textContent = '';
}
/** A pass works once. */
function again() {
  pass = '';
  $('#check').classList.remove('asks');
  if (widget) window.turnstile.reset(widget);
}
async function passed() {
  for (let i = 0; widget !== null && !pass && i < 60; i++) await new Promise((r) => setTimeout(r, 250));
  return pass;
}

/* ---------- the door ---------- */
function door(why = '') {
  d = null;
  $('#view').replaceChildren();
  $('#desk').hidden = true;
  $('#door').hidden = false;
  $('#no').textContent = why;
  check().catch(() => (widget = null));
  document.title = 'Islands admin';
}
$('#in').onsubmit = async (e) => {
  e.preventDefault();
  const b = $('#in button');
  b.disabled = true;
  $('#no').textContent = '';
  try {
    await call('login', { password: $('#pw').value, code: $('#code').value, human: await passed() });
    $('#in').reset();
    view = 'waiting';
    await load();
    $('#hello').focus();
  } catch (err) {
    $('#no').textContent = err.message;
    again();
    $('#code').value = '';
    $('#code').focus();
  }
  b.disabled = false;
};
$('#out').onclick = () => call('logout', {}).then(() => door('You are signed out'), fail);

/* ---------- the desk ---------- */
async function load() {
  d = await call('all');
  got = Date.now();
  $('#door').hidden = true;
  $('#desk').hidden = false;
  draw();
}
function note(n, ...acts) {
  return el(
    'li',
    {},
    el('div', {}, el('p', {}, n.text), el('small', {}, `${n.name || 'No name'}, ${where(n.place)}, `, time(n.at))),
    el('div', { className: 'acts' }, ...acts),
  );
}
const one = (n, doing, said) => async () => {
  await call('notes', { ids: [n.id], act: doing });
  return said;
};
const VIEWS = {
  waiting() {
    if (!d.waiting.length)
      return [el('p', { className: 'none' }, 'Nothing to read. When somebody leaves a note, it shows up here first.')];
    const list = el('ul', { className: 'notes' });
    for (const n of d.waiting)
      list.append(
        note(
          n,
          act('Show it', 'yes', one(n, 'show', 'The note is on the islands. Visitors see it within a minute')),
          act('Delete', 'no', one(n, 'delete', 'Deleted'), 'Sure?'),
        ),
      );
    const ids = d.waiting.map((n) => n.id);
    return [
      list,
      ids.length > 4
        ? act(
            `Delete all ${ids.length}`,
            'no',
            async () => `Deleted ${many((await call('notes', { ids, act: 'delete' })).changed, 'note')}`,
            `Really delete all ${ids.length}?`,
          )
        : null,
    ];
  },
  shown() {
    if (!d.shown.length) return [el('p', { className: 'none' }, 'No notes are on the islands yet.')];
    const list = el('ul', { className: 'notes' });
    for (const n of d.shown)
      list.append(
        note(
          n,
          act('Hide it', '', one(n, 'hide', 'Hidden. It is back under Waiting')),
          act('Delete', 'no', one(n, 'delete', 'Deleted'), 'Sure?'),
        ),
      );
    return [list];
  },
  scores() {
    if (!d.scores.length) return [el('p', { className: 'none' }, 'Nobody has put a score on a board yet.')];
    const by = Object.fromEntries(d.races.map((r) => [r.id, r])),
      has = d.races.filter((r) => d.scores.some((s) => s.race === r.id));
    if (!has.some((r) => r.id === race)) race = '';
    const pick = el('select', { ariaLabel: 'Which challenge' }, new Option('All challenges, newest first', ''));
    for (const r of has)
      pick.append(new Option(`${r.name}, ${r.world} (${d.scores.filter((s) => s.race === r.id).length})`, r.id));
    pick.value = race;
    pick.onchange = () => {
      race = pick.value;
      draw();
      $('#view select').focus();
    };
    let rows = d.scores;
    if (race)
      rows = rows.filter((s) => s.race === race).sort((a, b) => (by[race].low ? 1 : -1) * (a.score - b.score) || a.at - b.at);
    const body = el('tbody');
    rows.forEach((s, i) => {
      const r = by[s.race];
      if (!r) return;
      body.append(
        el(
          'tr',
          {},
          el('td', {}, race ? `${i + 1}` : r.name),
          el('td', {}, s.name || 'No name'),
          el('td', { className: 'num' }, points(r, s.score)),
          el('td', { className: 'when' }, time(s.at)),
          el(
            'td',
            {},
            act(
              'Remove',
              'no',
              async () => {
                await call('scores', { race: s.race, who: s.who });
                return 'Removed from the board';
              },
              'Sure?',
            ),
          ),
        ),
      );
    });
    const heads = [race ? 'Rank' : 'Challenge', 'Pilot', 'Best', 'When', ''].map((t) => el('th', { scope: 'col' }, t));
    heads[3].className = 'when';
    return [el('div', { className: 'tools' }, pick), el('table', {}, el('thead', {}, el('tr', {}, ...heads)), body)];
  },
  safety() {
    const list = el('ul', { className: 'notes' });
    for (const s of d.sessions)
      list.append(
        el(
          'li',
          {},
          el(
            'div',
            {},
            el('p', {}, s.here ? 'This browser' : 'Another browser'),
            el('small', {}, `${s.place || 'Unknown place'}, signed in `, time(s.at)),
          ),
        ),
      );
    return [
      el(
        'p',
        { className: 'none' },
        d.sums.wrong
          ? `${many(d.sums.wrong, 'wrong try', 'wrong tries')} to sign in today. Ten from one connection lock it out until tomorrow.`
          : 'No wrong tries to sign in today. You are signed out after 12 hours.',
      ),
      el('h2', {}, 'Signed in now'),
      list,
      act(
        'Sign out everywhere',
        'no',
        async () => {
          await call('logout', { all: true });
          return '';
        },
        'Sign out this browser too?',
      ),
    ];
  },
};
function draw() {
  const { waiting, shown, scores, pilots } = d.sums;
  document.title = waiting ? `(${waiting}) Islands admin` : 'Islands admin';
  $('#hello').textContent = waiting ? `${many(waiting, 'note')} to read` : 'All caught up';
  $('#sub').textContent =
    `${waiting ? 'Nobody else can see them until you show them. ' : ''}${many(shown, 'note')} on the islands, and ${many(scores, 'score')} by ${many(pilots, 'pilot')}.`;
  for (const b of document.querySelectorAll('#tabs button')) {
    b.toggleAttribute('aria-current', b.dataset.v === view);
    if (b.dataset.v === view) b.setAttribute('aria-current', 'page');
    const i = b.querySelector('i');
    if (i) i.textContent = d.sums[b.dataset.v];
  }
  $('#view').replaceChildren(...VIEWS[view]().filter(Boolean));
}
$('#tabs').onclick = (e) => {
  const b = e.target.closest('[data-v]');
  if (!b) return;
  view = b.dataset.v;
  say();
  draw();
};
// coming back to this tab shows what happened in the meantime
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && d && Date.now() - got > REFRESH) load().catch(fail);
});

load().catch((e) => door(e instanceof Out ? '' : e.message));
