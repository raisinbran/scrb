/**
 * DEV-ONLY proof of the Sign in with ChatGPT (SIWC) plan-use route, public data only. Nothing here ships.
 * Follows the open-source token-sharing pages at developers.openai.com/siwc (registration and sign-in, models and inference).
 *
 *   register : browser sign-in and consent on 127.0.0.1, token exchange, ID-token validation, protected token file
 *   probe    : refresh if needed, list models, send ONE tiny public prompt, count success only after response.completed
 *
 * The token file must be outside Git. Tokens, codes and the prompt reply are never printed or logged: output is status,
 * error codes, scope names, model slugs and counts. `probe` refuses to run unless --app-limit-set is passed, which attests
 * that a weekly limit below 100% is set for this app in ChatGPT settings (the supported way to stop credit use for a
 * partner app). It cannot verify that, so it is a stated condition, not a check.
 */
import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from 'node:crypto';
import { createServer } from 'node:http';
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { assertOutsideGit } from './agenda-twopass.js';

const AUTH = 'https://auth.openai.com/api/accounts';
const API = 'https://api.openai.com/v1';
export const SCOPES =
  'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const DYNAMIC_CLIENT = 'dynamic_agent_client';

const b64url = (b: Buffer): string => b.toString('base64url');

export function newPkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
}

export interface AuthRequest {
  clientId: string;
  hostId: string;
  appName?: string | undefined;
  redirectUri: string;
  state: string;
  nonce: string;
  challenge: string;
  loginHint?: string | undefined;
}

export function authorizeUrl(r: AuthRequest): string {
  const u = new URL(`${AUTH}/authorize`);
  const p = u.searchParams;
  p.set('client_id', r.clientId);
  if (r.clientId === DYNAMIC_CLIENT) {
    p.set('agent_name_hint', r.appName ?? 'Scribe dev proof');
    p.set('ext_agent_host_id', r.hostId);
  }
  p.set('response_type', 'code');
  p.set('redirect_uri', r.redirectUri);
  p.set('scope', SCOPES);
  p.set('resource', API);
  p.set('state', r.state);
  p.set('nonce', r.nonce);
  p.set('code_challenge_method', 'S256');
  p.set('code_challenge', r.challenge);
  if (r.loginHint) p.set('login_hint', r.loginHint);
  return u.toString();
}

export type Callback =
  | { ok: true; code: string; clientId: string | undefined; scope: string | undefined }
  | { ok: false; error: string };

/** Validates state first; a denied or malformed callback never yields a code. Fixed error codes only. */
export function parseCallback(query: URLSearchParams, expectedState: string): Callback {
  if (query.get('state') !== expectedState) return { ok: false, error: 'E_STATE' };
  if (query.get('error')) return { ok: false, error: 'E_DENIED' };
  const code = query.get('code');
  if (!code) return { ok: false, error: 'E_NO_CODE' };
  return {
    ok: true,
    code,
    clientId: query.get('client_id') ?? undefined,
    scope: query.get('scope') ?? undefined,
  };
}

export interface IdClaims {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nonce?: string;
  sub?: string;
}

/** Checks the claims the sign-in page requires (signature is checked separately). */
export function checkClaims(
  c: IdClaims,
  issuedClientId: string,
  nonce: string,
  now = Date.now() / 1000,
): void {
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(issuedClientId)) throw new Error('E_ID_AUD');
  if (typeof c.exp !== 'number' || c.exp <= now) throw new Error('E_ID_EXP');
  if (c.nonce !== nonce) throw new Error('E_ID_NONCE');
  if (!c.sub || !c.iss || !/^https:\/\/auth\.openai\.com(\/|$)/.test(c.iss))
    throw new Error('E_ID_ISS');
}

export function hasPlanScope(scope: string | undefined): boolean {
  return (scope ?? '').split(/\s+/).includes('chatgpt.tokens.use.direct');
}

const parseJwt = (
  jwt: string,
): { header: Record<string, string>; claims: IdClaims; signed: string; sig: Buffer } => {
  const [h, p, s] = jwt.split('.');
  if (!h || !p || !s) throw new Error('E_ID_SHAPE');
  return {
    header: JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as Record<string, string>,
    claims: JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as IdClaims,
    signed: `${h}.${p}`,
    sig: Buffer.from(s, 'base64url'),
  };
};

async function verifyIdToken(idToken: string, clientId: string, nonce: string): Promise<IdClaims> {
  const t = parseJwt(idToken);
  if (t.header.alg !== 'RS256') throw new Error('E_ID_ALG');
  const disc = (await (
    await fetch('https://auth.openai.com/.well-known/openid-configuration')
  ).json()) as {
    jwks_uri?: string;
  };
  if (!disc.jwks_uri || !disc.jwks_uri.startsWith('https://auth.openai.com/'))
    throw new Error('E_JWKS');
  const jwks = (await (await fetch(disc.jwks_uri)).json()) as {
    keys: (Record<string, string> & { kid?: string })[];
  };
  const jwk = jwks.keys.find((k) => k.kid === t.header.kid);
  if (!jwk) throw new Error('E_JWKS_KID');
  const key = createPublicKey({ key: jwk as never, format: 'jwk' });
  if (!cryptoVerify('RSA-SHA256', Buffer.from(t.signed), key, t.sig)) throw new Error('E_ID_SIG');
  checkClaims(t.claims, clientId, nonce);
  return t.claims;
}

export interface TokenRecord {
  email?: string | undefined;
  issuer: string;
  subject: string;
  client_id: string;
  ext_agent_host_id: string;
  id_token: string;
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  scopes: string[];
  saved_at: string;
}

/** Atomic, owner-only write of the token record; the path must be outside Git. */
export function saveTokens(path: string, rec: TokenRecord): void {
  assertOutsideGit(path);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600, flag: 'wx' });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

const loadTokens = (path: string): TokenRecord =>
  JSON.parse(readFileSync(path, 'utf8')) as TokenRecord;

async function tokenCall(body: Record<string, string>): Promise<Record<string, unknown>> {
  const r = await fetch(`${AUTH}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok)
    throw new Error(
      `E_TOKEN_${typeof j.error === 'string' ? j.error.replace(/[^a-z_]/gi, '').slice(0, 40) : r.status}`,
    );
  return j;
}

async function register(tokenPath: string, hostId: string): Promise<void> {
  const pkce = newPkce();
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));
  const result = await new Promise<{ cb: Callback; redirectUri: string }>((resolve, reject) => {
    const srv = createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (u.pathname !== '/auth/callback') {
        res.writeHead(404).end();
        return;
      }
      const cb = parseCallback(u.searchParams, state);
      res
        .writeHead(200, { 'content-type': 'text/plain' })
        .end(cb.ok ? 'Signed in. You can close this tab.' : 'Sign-in not completed.');
      srv.close();
      const port = (srv.address() as { port?: number } | null)?.port;
      resolve({ cb, redirectUri: `http://127.0.0.1:${port ?? 0}/auth/callback` });
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      const redirectUri = `http://127.0.0.1:${port}/auth/callback`;
      const url = authorizeUrl({
        clientId: DYNAMIC_CLIENT,
        hostId,
        redirectUri,
        state,
        nonce,
        challenge: pkce.challenge,
      });
      console.log(`Open this address in your browser and approve:\n${url}`);
      setTimeout(() => {
        srv.close();
        reject(new Error('E_TIMEOUT'));
      }, 10 * 60_000).unref();
    });
  });
  if (!result.cb.ok) throw new Error(result.cb.error);
  const issued = result.cb.clientId;
  if (!issued || issued === DYNAMIC_CLIENT) throw new Error('E_NO_ISSUED_CLIENT');
  const t = await tokenCall({
    grant_type: 'authorization_code',
    client_id: issued,
    code: result.cb.code,
    code_verifier: pkce.verifier,
    redirect_uri: result.redirectUri,
    resource: API,
  });
  const scope = typeof t.scope === 'string' ? t.scope : result.cb.scope;
  const claims = await verifyIdToken(String(t.id_token), issued, nonce);
  if (!hasPlanScope(scope)) throw new Error('E_PLAN_SCOPE_MISSING');
  saveTokens(tokenPath, {
    issuer: claims.iss!,
    subject: claims.sub!,
    client_id: issued,
    ext_agent_host_id: hostId,
    id_token: String(t.id_token),
    access_token: String(t.access_token),
    refresh_token: String(t.refresh_token),
    token_type: 'Bearer',
    expires_in: Number(t.expires_in),
    scopes: String(scope).split(/\s+/),
    saved_at: new Date().toISOString(),
  });
  console.log(JSON.stringify({ registered: true, scopes: String(scope).split(/\s+/) }));
}

/** Reads server-sent events; success only after response.completed. Returns fixed outcome codes and counts, never text. */
export async function readStream(
  body: ReadableStream<Uint8Array>,
): Promise<{ outcome: string; chars: number }> {
  const dec = new TextDecoder();
  let buf = '';
  let chars = 0;
  let outcome = 'E_STREAM_ENDED';
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const ev = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = ev
        .split('\n')
        .find((l) => l.startsWith('data:'))
        ?.slice(5)
        .trim();
      if (!data || data === '[DONE]') continue;
      let j: {
        type?: string;
        delta?: string;
        response?: { error?: { code?: string } };
        error?: { code?: string };
      };
      try {
        j = JSON.parse(data);
      } catch {
        continue;
      }
      if (j.type === 'response.output_text.delta') chars += (j.delta ?? '').length;
      else if (j.type === 'response.completed') outcome = 'completed';
      else if (j.type === 'response.failed')
        outcome = `failed:${(j.response?.error?.code ?? 'unknown').replace(/[^a-z_0-9]/gi, '').slice(0, 60)}`;
      else if (j.type === 'response.incomplete') outcome = 'incomplete';
      else if (j.type === 'error')
        outcome = `error:${(j.error?.code ?? 'unknown').replace(/[^a-z_0-9]/gi, '').slice(0, 60)}`;
    }
  }
  return { outcome, chars };
}

async function probe(tokenPath: string, model: string | undefined): Promise<void> {
  let rec = loadTokens(tokenPath);
  // Refresh before use; the access token lifetime is short and the refresh token rotates.
  const r = await tokenCall({
    grant_type: 'refresh_token',
    client_id: rec.client_id,
    refresh_token: rec.refresh_token,
    resource: API,
  });
  const scope = typeof r.scope === 'string' ? r.scope : rec.scopes.join(' ');
  if (!hasPlanScope(scope)) throw new Error('E_PLAN_SCOPE_MISSING');
  rec = {
    ...rec,
    access_token: String(r.access_token),
    refresh_token: String(r.refresh_token ?? rec.refresh_token),
    expires_in: Number(r.expires_in),
    scopes: scope.split(/\s+/),
    saved_at: new Date().toISOString(),
  };
  saveTokens(tokenPath, rec);
  const auth = { authorization: `Bearer ${rec.access_token}` };
  const ml = await fetch(`${API}/models`, { headers: auth });
  if (!ml.ok) throw new Error(`E_MODELS_${ml.status}`);
  const models =
    ((await ml.json()) as { models?: { slug: string; visibility?: string }[] }).models ?? [];
  const slugs = models.filter((m) => m.visibility === 'list').map((m) => m.slug);
  console.log(JSON.stringify({ modelsListed: slugs }));
  const pick = model ?? slugs[0];
  if (!pick || !slugs.includes(pick)) throw new Error('E_MODEL_NOT_LISTED');
  const resp = await fetch(`${API}/responses`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: pick,
      store: false,
      stream: true,
      input: [{ role: 'user', content: 'Reply with the single word OK.' }],
    }),
  });
  if (!resp.ok || !resp.body) {
    const j = (await resp.json().catch(() => ({}))) as { error?: { code?: string } };
    throw new Error(
      `E_RESPONSES_${resp.status}_${(j.error?.code ?? 'none').replace(/[^a-z_0-9]/gi, '').slice(0, 60)}`,
    );
  }
  const s = await readStream(resp.body);
  console.log(JSON.stringify({ model: pick, outcome: s.outcome, replyChars: s.chars }));
  if (s.outcome !== 'completed') throw new Error('E_NOT_COMPLETED');
}

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main(): Promise<void> {
  const cmd = process.argv[2];
  const tokenPath = arg('tokens');
  if (!tokenPath) throw new Error('--tokens <file outside git> is required');
  assertOutsideGit(tokenPath);
  if (cmd === 'register') {
    await register(tokenPath, arg('host-id') ?? `scribe-dev-${randomBytes(6).toString('hex')}`);
  } else if (cmd === 'probe') {
    if (!process.argv.includes('--app-limit-set')) throw new Error('E_APP_LIMIT_UNCONFIRMED');
    await probe(tokenPath, arg('model'));
  } else throw new Error('usage: register|probe --tokens <file>');
}

if (process.argv[1]?.endsWith('agenda-siwc-proof.ts')) {
  main().catch((e: unknown) => {
    console.error(
      e instanceof Error && /^E_[A-Z0-9_a-z]+$/.test(e.message) ? e.message : 'E_FAILED',
    );
    process.exit(1);
  });
}
