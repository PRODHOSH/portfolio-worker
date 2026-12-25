import { Oops, type Env } from './tools';
import { passes, type Action, type Verdict } from './verdict';

/**
 * Cloudflare Turnstile: is this a person? It is on when both keys are set. The browser brings a token, and only
 * Cloudflare can say whether it is real, unused, and made on the right page for the right thing.
 */
export const guarded = (env: Env) => !!env.TURNSTILE_KEY && !!env.TURNSTILE_SECRET;
export async function human(env: Env, token: unknown, action: Action, hosts: string[]) {
  if (!guarded(env)) return;
  if (typeof token !== 'string' || !token || token.length > 2048)
    throw new Oops(403, 'The check for robots has not finished. Wait a moment and try again');
  let v: Verdict;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token }),
      signal: AbortSignal.timeout(5000),
    });
    v = await r.json();
  } catch {
    throw new Oops(503, 'The check for robots is not answering. Try again in a moment');
  }
  if (passes(v, action, hosts, env.TURNSTILE_SECRET!)) return;
  console.warn('turnstile', action, v['error-codes'], v.action, v.hostname);
  throw new Oops(403, 'The check for robots did not go through. Please try again');
}
