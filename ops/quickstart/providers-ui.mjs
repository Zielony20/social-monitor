#!/usr/bin/env node
// Local "Providers" page: enter the AI scoring key in the browser instead of key files.
// Usage: node ops/quickstart/providers-ui.mjs   (env: UI_PORT=8091, APP_PORT=8090)
// It only writes the key to .social-monitor/ (mode 0600, git-ignored) and re-runs ./start.sh.
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const STATE = join(ROOT, '.social-monitor');
const UI_PORT = Number(process.env.UI_PORT || 8091);
const APP_PORT = Number(process.env.APP_PORT || 8090);
const CODEX_AUTH = process.env.CODEX_AUTH_FILE || join(homedir(), '.codex', 'auth.json');
const LOG = join(STATE, 'providers-ui.log');
const KEY_FILE = join(STATE, 'providers-ui.key');
const PROVIDERS = {
  'openrouter-systemone': { label: 'OpenRouter (SystemOne/Jev, default)', flag: '--openrouter-key-file' },
  'openai-decisions': { label: 'OpenAI (Decisions)', flag: '--openai-key-file' },
};
let running = false;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const configured = () => existsSync(join(STATE, 'scoring.env')) && /KEY=.+/.test(readFileSync(join(STATE, 'scoring.env'), 'utf8'));
const tail = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]|\r/g, '\n').split('\n').filter((l) => l.trim()).slice(-15).join('\n') : '');

function page(msg = '') {
  const options = Object.entries(PROVIDERS).map(([id, p]) => `<option value="${id}">${esc(p.label)}</option>`).join('');
  return `<!doctype html><meta charset=utf-8><title>Social Monitor – Providers</title>
<style>body{font:15px system-ui;max-width:560px;margin:40px auto;padding:0 16px}input,select,button{width:100%;padding:8px;margin:6px 0;box-sizing:border-box}
.ok{color:#15803d}.warn{color:#b45309}pre{background:#f3f4f6;padding:8px;overflow:auto;font-size:12px}</style>
<h2>AI providers</h2>
<p>Scoring key: <b class="${configured() ? 'ok' : 'warn'}">${configured() ? 'configured' : 'not set'}</b>
 · Codex login: <b class="${existsSync(CODEX_AUTH) ? 'ok' : 'warn'}">${existsSync(CODEX_AUTH) ? 'found' : 'missing (run codex login)'}</b>
 · <a href="http://localhost:${APP_PORT}/feed">open app</a></p>
${msg ? `<p><b>${esc(msg)}</b></p>` : ''}
<form method=post action=/providers>
<select name=provider>${options}</select>
<input name=key type=password placeholder="API key" autocomplete=off required>
<button>Save key and restart</button></form>
<p>Saving re-runs <code>./start.sh --ai codex</code> (takes about a minute). The key is stored only in <code>.social-monitor/</code> and is never shown again.</p>
<pre id=log>${esc(tail())}</pre>
${running ? '<script>setTimeout(()=>location.reload(),5000)</script>' : ''}`;
}

function restart(provider, key) {
  writeFileSync(KEY_FILE, key, { mode: 0o600 });
  chmodSync(KEY_FILE, 0o600);
  const args = ['start.sh', '--no-open', '--port', String(APP_PORT), '--ai', 'codex', '--codex-auth-file', CODEX_AUTH, '--scoring-provider', provider, PROVIDERS[provider].flag, KEY_FILE];
  const env = { ...process.env };
  if (provider === 'openai-decisions') { // pinned prebuilt image lacks Decisions, see docs/reference/self-hosting.md
    env.SELFHOST_BACKEND_IMAGE = 'social-monitor-backend:decisions';
    args.splice(1, 0, '--local-images');
  }
  const out = openSync(LOG, 'w', 0o600);
  const child = spawn('bash', args, { cwd: ROOT, env, stdio: ['ignore', out, out] });
  running = true;
  child.on('exit', () => { running = false; });
}

createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  // DNS-rebinding / cross-site guard: this page handles secrets.
  if (!['localhost', '127.0.0.1'].includes(host)) { res.writeHead(403).end('forbidden'); return; }
  const send = (code, body) => res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' }).end(body);
  if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/providers'))) return send(200, page());
  if (req.method === 'POST' && req.url === '/providers') {
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) { res.writeHead(403).end('forbidden'); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 8192) req.destroy(); });
    req.on('end', () => {
      const form = new URLSearchParams(body);
      const provider = form.get('provider');
      const key = (form.get('key') || '').trim();
      if (!PROVIDERS[provider]) return send(400, page('Unknown provider.'));
      if (!/^\S{8,512}$/.test(key)) return send(400, page('Key must be 8-512 characters without whitespace.'));
      if (!existsSync(CODEX_AUTH)) return send(400, page(`Codex login file not found: ${CODEX_AUTH}`));
      if (provider === 'openai-decisions' && spawnSync('docker', ['image', 'inspect', 'social-monitor-backend:decisions'], { stdio: 'ignore' }).status !== 0) return send(400, page('Build the backend image first: docker build -t social-monitor-backend:decisions .'));
      if (running) return send(409, page('A restart is already running.'));
      restart(provider, key);
      send(202, page('Key saved, restarting Social Monitor…'));
    });
    return;
  }
  res.writeHead(404).end('not found');
}).listen(UI_PORT, '127.0.0.1', () => console.log(`Providers page: http://localhost:${UI_PORT}/providers`));

