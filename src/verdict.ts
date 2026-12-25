/** Reading Cloudflare's answer about a Turnstile token. No imports, so that the tests can load it directly. */
export type Action = 'note' | 'login';
export type Verdict = { success?: boolean; action?: string; hostname?: string; 'error-codes'?: string[] };

/** Cloudflare's published test secrets. Their answers never carry an action or a real host name. */
const practice = (secret: string) => /^[123]x0{30,}AA$/.test(secret);
export const passes = (v: Verdict, action: Action, hosts: string[], secret: string) =>
  v.success === true && (practice(secret) || (v.action === action && hosts.includes(v.hostname ?? '')));
