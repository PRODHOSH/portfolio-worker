<div align="center">

# portfolio-worker

**The post office and the scoreboard of [my islands](https://github.com/PRODHOSH/portfolio).**

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflareworkers&logoColor=white)](https://developers.cloudflare.com/workers/)
[![D1](https://img.shields.io/badge/database-D1-1b2145?logo=sqlite&logoColor=white)](https://developers.cloudflare.com/d1/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Dependencies at runtime: 0](https://img.shields.io/badge/runtime%20dependencies-0-2c716d)](package.json)

</div>

My portfolio is a small game: ten islands, a plane, and a solar system above them. Visitors can throw a note into the sea in a bottle, and race for a place on fourteen leaderboards. This is the small server that lets them share those with each other.

The website works without it. Notes and scores then stay in the visitor's own browser.

## What it does

| Route                   | What it is for                                                                   |
| ----------------------- | -------------------------------------------------------------------------------- |
| `GET /v1/notes?place=…` | The approved notes of a place                                                    |
| `POST /v1/notes`        | Leave a note. Nobody sees it until I approve it                                  |
| `GET /v1/scores?race=…` | The ten best scores of a race, and your own rank                                 |
| `POST /v1/scores`       | Send a score. A worse one never replaces a better one                            |
| `/admin`                | My page, behind a password and Google Authenticator: read notes, tidy the boards |

## How it stays tidy

- **No accounts.** A visitor is a fingerprint of a random number their own browser made up
- **No addresses kept.** Requests are counted with a salted hash that changes every day, and old days are deleted
- **Read before shown.** Every note waits for approval, links are refused, and so are rude names
- **Hard to flood.** Cloudflare's rate limiter answers first, then there are limits per day and a limit on how many notes can wait
- **No robots.** [Turnstile](https://developers.cloudflare.com/turnstile/) checks whoever leaves a note or signs in, and asks for a click only when it is unsure
- **Only my site may use it from a browser.** `ORIGINS` lists who

## How the admin page is locked

- **Two locks.** A password and a six-digit code, checked together. The page never says which one was wrong, and a code works once
- **Ten tries.** After ten failed sign-ins from one connection it stays shut until the next day (UTC)
- **Short sessions.** Twelve hours, in a cookie that scripts and other sites cannot use. The database only keeps a hash of it. A new password signs everybody out
- **Nothing to inject into.** Notes are shown as text, and the page may only run its own files

## Fair play

Scores are sent by the visitor's browser, so somebody determined can fake one. Impossible scores are refused, and I can delete the rest.

## Try it on your computer

You need Node 22.18 or newer.

```bash
npm install
```

Copy `.dev.vars.example` to `.dev.vars` and fill it in. Then:

```bash
npm run dev
```

It runs on [localhost:8787](http://localhost:8787). The tests start their own copy with an empty database:

```bash
npm test
```

Some of them ask Cloudflare's Turnstile test keys, so they need the internet.

To use it from the website, put `VITE_API_URL=http://localhost:8787` in `.env.development.local` of the website and restart it.

## Put it online

1. `npx wrangler login`
2. `npx wrangler d1 create portfolio-worker`, then put the id it prints into `wrangler.jsonc` as `database_id`
3. `npm run deploy` creates the tables, puts the worker online and prints its address
4. `openssl rand -hex 32 | npx wrangler secret put SALT` makes a random salt that nobody has to remember
5. `npm run password` asks for a password and shows a QR code for Google Authenticator. Run it again for a new password or a new phone
6. Optional: create a Turnstile widget for the website's and the worker's host names. Put its site key into `wrangler.jsonc` as `TURNSTILE_KEY`, deploy, then run `npx wrangler secret put TURNSTILE_SECRET`. The check starts when both are there, and `npx wrangler secret delete TURNSTILE_SECRET` switches it off
7. In the settings of the website, set `VITE_API_URL` to that address and build it again. The build adds the address to the security header by itself

If the website has another address than prodhosh.me, such as a `pages.dev` one, add it to `ORIGINS` in `wrangler.jsonc` and deploy again.

## Where things are

| File                                           | What is in it                                               |
| ---------------------------------------------- | ----------------------------------------------------------- |
| [`src/index.ts`](src/index.ts)                 | The public routes                                           |
| [`src/races.ts`](src/races.ts)                 | Which places and races exist, and which scores are possible |
| [`src/text.ts`](src/text.ts)                   | Cleaning up what people type                                |
| [`src/admin.ts`](src/admin.ts)                 | Signing in, and what the admin page may do                  |
| [`src/totp.ts`](src/totp.ts)                   | The codes of the authenticator app                          |
| [`src/human.ts`](src/human.ts)                 | Asking Turnstile whether this is a person                   |
| [`src/tools.ts`](src/tools.ts)                 | The limits, and what everything else shares                 |
| [`public/`](public)                            | The admin page itself                                       |
| [`scripts/password.mjs`](scripts/password.mjs) | Sets the password and connects the phone                    |
| [`migrations/`](migrations)                    | The tables                                                  |

**Built by [Prodhosh](https://prodhosh.me)** with Claude Opus 5.6.
