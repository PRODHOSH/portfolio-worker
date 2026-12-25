// npm run password: choose the password of /admin, connect Google Authenticator, and hand both to Cloudflare.
// Nothing is written to a file, and the secrets are cleared from the screen at the end.
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { encode } from 'uqr';
import { checkCode, toBase32 } from '../src/totp.ts';

const { stdin, stdout } = process;
if (!stdin.isTTY) {
  console.error('Run this in a terminal.');
  process.exit(1);
}
const quit = () => {
  stdout.write('\x1b[2J\x1b[3J\x1b[H');
  console.log('Stopped. Nothing was changed.');
  process.exit(1);
};
function ask(question, hidden = false) {
  return new Promise((done) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    rl.on('SIGINT', quit);
    rl.question(question, (a) => {
      rl.close();
      if (hidden) stdout.write('\n');
      done(a);
    });
    // what is typed after the question stays invisible
    if (hidden) rl._writeToOutput = () => {};
  });
}
/** Dark squares on white whatever the colours of the terminal are, or the camera cannot read it. */
export function draw(text) {
  const { data, size } = encode(text, { border: 2 });
  let out = '';
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x++) {
      const c = (dark) => (dark ? 16 : 231);
      out += `\x1b[38;5;${c(data[y][x])};48;5;${c(data[y + 1]?.[x])}m▀`;
    }
    out += '\x1b[0m\n';
  }
  return out;
}

console.log('\nThis sets the two locks of your admin page: a password and Google Authenticator.\n');
let password = '';
for (;;) {
  password = await ask('Choose a password, at least 10 characters (it stays invisible): ', true);
  if (password.length < 10) console.log('Too short.\n');
  else if (password !== password.trim()) console.log('No spaces at the start or the end, please.\n');
  else if ((await ask('Type it again: ', true)) !== password) console.log('Those two were different.\n');
  else break;
}
const secret = toBase32(crypto.getRandomValues(new Uint8Array(20)));
console.log('\nOpen Google Authenticator on your phone, press +, then "Scan a QR code":\n');
console.log(draw(`otpauth://totp/Islands%20admin:prodhosh?secret=${secret}&issuer=Islands%20admin`));
console.log(`No camera? Choose "Enter a setup key" and type: ${secret.match(/.{4}/g).join(' ')}\n`);
while (!(await checkCode(secret, (await ask('Type the 6 digits it shows now: ')).replace(/\s/g, ''))))
  console.log('That is not it. Wait for a new code, and check that the time on your phone is set automatically.');

stdout.write('\x1b[2J\x1b[3J\x1b[H');
console.log('The code is right. Sending both to Cloudflare...');
const r = spawnSync('npx', ['wrangler', 'secret', 'bulk'], {
  input: JSON.stringify({ ADMIN_PASSWORD: password, ADMIN_TOTP: secret }),
  stdio: ['pipe', 'inherit', 'inherit'],
});
if (r.status) {
  console.log('\nCloudflare did not take it. Delete "Islands admin" from Google Authenticator and run this again.');
  process.exit(1);
}
console.log('\nDone. Your admin page is /admin on the address of the worker.');
