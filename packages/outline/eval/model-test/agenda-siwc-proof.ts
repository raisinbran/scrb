/**
 * DEV-ONLY proof of the Sign in with ChatGPT (SIWC) plan-use route, public data only. Nothing here ships.
 * Follows the open-source token-sharing pages at developers.openai.com/siwc (registration and sign-in, models and inference).
 *
 *   register : browser sign-in and consent on 127.0.0.1, token exchange, ID-token validation, protected token file
 *   probe    : refresh if needed, list models, send ONE tiny public prompt, count success only after response.completed
 *
 * The token file must be outside Git. Tokens, codes and the prompt reply are never printed or logged: output is status,
 * error codes, scope names, model slugs and counts. `probe` refuses to run unless `--app-limit-set <issued client id>` repeats
 * the client id that `register` printed, which attests that a weekly limit below 100% is set for that registered app in
 * ChatGPT settings (the supported way to stop credit use for a partner app). The script cannot verify the setting, so it is a
 * supervised, stated condition. POSIX only: Windows owner-only ACLs are not established here, so Windows is refused.
 */
import {
  createHash,
  createPublicKey,
  randomBytes,
  randomUUID,
  verify as cryptoVerify,
} from 'node:crypto';
import { createServer } from 'node:http';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { assertOutsideGit } from './agenda-twopass.js';

const ISSUER = 'https://auth.openai.com';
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

/** The documented host id formats; this proof uses the UUID URI form. */
export const HOST_ID_PATTERN =
  /^(urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|urn:ietf:params:oauth:jwk-thumbprint:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+|did:key:[A-Za-z0-9]+)$/;

export function authorizeUrl(r: AuthRequest): string {
  if (!HOST_ID_PATTERN.test(r.hostId)) throw new Error('E_HOST_ID');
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
  issuer: string,
  now = Date.now() / 1000,
): void {
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(issuedClientId)) throw new Error('E_ID_AUD');
  if (typeof c.exp !== 'number' || c.exp <= now) throw new Error('E_ID_EXP');
  if (c.nonce !== nonce) throw new Error('E_ID_NONCE');
  if (!c.sub || c.iss !== issuer) throw new Error('E_ID_ISS');
}

export function hasPlanScope(scope: string | undefined): boolean {
  return (scope ?? '').split(/\s+/).includes('chatgpt.tokens.use.direct');
}

const DEADLINE_MS = 30_000;
const STREAM_DEADLINE_MS = 120_000;
type FetchFn = typeof fetch;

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

async function getJson(f: FetchFn, url: string): Promise<unknown> {
  const r = await f(url, { signal: AbortSignal.timeout(DEADLINE_MS) });
  if (!r.ok) throw new Error('E_DISCOVERY');
  return r.json();
}

/** Signature against the published JWKS, then claims; the issuer comes from the trusted discovery document. */
export async function verifyIdToken(
  idToken: string,
  clientId: string,
  nonce: string,
  f: FetchFn = fetch,
): Promise<IdClaims> {
  const t = parseJwt(idToken);
  if (t.header.alg !== 'RS256') throw new Error('E_ID_ALG');
  const disc = (await getJson(f, `${ISSUER}/.well-known/openid-configuration`)) as {
    issuer?: string;
    jwks_uri?: string;
  };
  const issuer = disc.issuer;
  if (!issuer || (issuer !== ISSUER && !issuer.startsWith(`${ISSUER}/`)))
    throw new Error('E_ISSUER');
  if (!disc.jwks_uri || !disc.jwks_uri.startsWith(`${ISSUER}/`)) throw new Error('E_JWKS');
  const jwks = (await getJson(f, disc.jwks_uri)) as {
    keys: (Record<string, string> & { kid?: string })[];
  };
  const jwk = jwks.keys.find((k) => k.kid === t.header.kid);
  if (!jwk) throw new Error('E_JWKS_KID');
  const key = createPublicKey({ key: jwk as never, format: 'jwk' });
  if (!cryptoVerify('RSA-SHA256', Buffer.from(t.signed), key, t.sig)) throw new Error('E_ID_SIG');
  checkClaims(t.claims, clientId, nonce, issuer);
  return t.claims;
}

export interface TokenRecord {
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

const str = (v: unknown): string => {
  if (typeof v !== 'string' || v.length === 0) throw new Error('E_TOKEN_SHAPE');
  return v;
};

/** Validates a token endpoint response; a missing field is an error, never the string "undefined". */
export function parseTokenResponse(
  j: Record<string, unknown>,
  fallbackScope?: string,
): {
  id_token?: string;
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope: string;
} {
  const expires = j.expires_in;
  if (typeof expires !== 'number' || !Number.isFinite(expires) || expires <= 0)
    throw new Error('E_TOKEN_SHAPE');
  const scope = typeof j.scope === 'string' ? j.scope : fallbackScope;
  return {
    ...(typeof j.id_token === 'string' ? { id_token: j.id_token } : {}),
    access_token: str(j.access_token),
    ...(typeof j.refresh_token === 'string' && j.refresh_token
      ? { refresh_token: j.refresh_token }
      : {}),
    expires_in: expires,
    scope: str(scope),
  };
}

const isRecord = (v: unknown): v is TokenRecord => {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    [
      'issuer',
      'subject',
      'client_id',
      'ext_agent_host_id',
      'id_token',
      'access_token',
      'refresh_token',
      'token_type',
      'saved_at',
    ].every((k) => typeof r[k] === 'string' && (r[k] as string).length > 0) &&
    typeof r.expires_in === 'number' &&
    Array.isArray(r.scopes) &&
    r.scopes.every((x) => typeof x === 'string')
  );
};

/**
 * The credential store must be a private directory under the user's home (or an explicit test root), POSIX only.
 * Windows is refused: a numeric mode does not establish an owner-only ACL there. Every component below the canonical root
 * is checked with lstat before anything is created or read: no links, owned by the user, not group or world writable, and the
 * final directory private (0700). Returns the canonical path to use, which is also what the Git check sees.
 */
export function assertPrivateStore(path: string, root = homedir()): string {
  if (process.platform === 'win32') throw new Error('E_PLATFORM_UNSUPPORTED');
  const lexRoot = resolve(root);
  const rel = relative(lexRoot, resolve(path));
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Error('E_STORE_LOCATION');
  let base: string;
  try {
    base = realpathSync(lexRoot);
  } catch {
    throw new Error('E_STORE_LOCATION');
  }
  const uid = process.getuid?.();
  const parts = rel.split(sep);
  const leafName = parts.pop()!;
  // A private final directory is required, so the file may not sit directly under the root.
  if (parts.length === 0) throw new Error('E_STORE_LOCATION');
  const rs = lstatSync(base);
  if (!rs.isDirectory() || rs.uid !== uid || (rs.mode & 0o022) !== 0)
    throw new Error('E_STORE_DIR');
  let cur = base;
  for (const [i, name] of parts.entries()) {
    cur = join(cur, name);
    let st = lstatOrNull(cur);
    if (!st) {
      mkdirSync(cur, { mode: 0o700 });
      st = lstat(cur);
    }
    const last = i === parts.length - 1;
    if (
      !st.isDirectory() ||
      st.isSymbolicLink() ||
      st.uid !== uid ||
      (st.mode & (last ? 0o077 : 0o022)) !== 0
    )
      throw new Error('E_STORE_DIR');
  }
  const target = join(cur, leafName);
  assertOutsideGit(target);
  const leaf = lstatOrNull(target);
  if (
    leaf &&
    (!leaf.isFile() || leaf.isSymbolicLink() || (leaf.mode & 0o077) !== 0 || leaf.uid !== uid)
  )
    throw new Error('E_STORE_FILE');
  return target;
}

const lstatOrNull = (p: string): Stats | null => {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
};
const lstat = (p: string): Stats => lstatSync(p);

/** Atomic, owner-only write of the token record into a private store. */
export function saveTokens(path: string, rec: TokenRecord, root = homedir()): void {
  const target = assertPrivateStore(path, root);
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600, flag: 'wx' });
  renameSync(tmp, target);
}

export function loadTokens(path: string, root = homedir()): TokenRecord {
  const target = assertPrivateStore(path, root);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(target, 'utf8'));
  } catch {
    throw new Error('E_STORE_READ');
  }
  if (!isRecord(raw)) throw new Error('E_STORE_SHAPE');
  return raw;
}

async function tokenCall(
  f: FetchFn,
  body: Record<string, string>,
): Promise<Record<string, unknown>> {
  const r = await f(`${AUTH}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(DEADLINE_MS),
  });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok)
    throw new Error(
      `E_TOKEN_${typeof j.error === 'string' ? j.error.replace(/[^a-z_]/gi, '').slice(0, 40) : r.status}`,
    );
  return j;
}

export interface CallbackServer {
  redirectUri: string;
  result: Promise<Callback>;
  close: () => void;
}

/** Starts the loopback listener and captures the exact redirect URI at listen time (never rebuilt after close). */
export function startCallbackServer(
  state: string,
  timeoutMs = 10 * 60_000,
): Promise<CallbackServer> {
  return new Promise((resolveServer, rejectServer) => {
    let settle!: (c: Callback) => void;
    const result = new Promise<Callback>((r) => (settle = r));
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
      settle(cb);
      srv.close();
    });
    srv.on('error', rejectServer);
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      const timer = setTimeout(() => {
        settle({ ok: false, error: 'E_TIMEOUT' });
        srv.close();
      }, timeoutMs);
      timer.unref();
      resolveServer({
        redirectUri: `http://127.0.0.1:${port}/auth/callback`,
        result,
        close: () => {
          clearTimeout(timer);
          srv.close();
        },
      });
    });
  });
}

export interface RegisterArgs {
  f?: FetchFn;
  tokenPath: string;
  root?: string;
  hostId: string;
  pkce: { verifier: string; challenge: string };
  state: string;
  nonce: string;
  redirectUri: string;
  callback: Callback;
}

/** Everything after the browser step: exchange with the SAME redirect URI, validate, store. Network is injectable. */
export async function completeRegistration(a: RegisterArgs): Promise<TokenRecord> {
  const f = a.f ?? fetch;
  if (!a.callback.ok) throw new Error(a.callback.error);
  const issued = a.callback.clientId;
  if (!issued || issued === DYNAMIC_CLIENT) throw new Error('E_NO_ISSUED_CLIENT');
  const t = parseTokenResponse(
    await tokenCall(f, {
      grant_type: 'authorization_code',
      client_id: issued,
      code: a.callback.code,
      code_verifier: a.pkce.verifier,
      redirect_uri: a.redirectUri,
      resource: API,
    }),
    a.callback.scope,
  );
  if (!t.id_token || !t.refresh_token) throw new Error('E_TOKEN_SHAPE');
  const claims = await verifyIdToken(t.id_token, issued, a.nonce, f);
  if (!hasPlanScope(t.scope)) throw new Error('E_PLAN_SCOPE_MISSING');
  const rec: TokenRecord = {
    issuer: claims.iss!,
    subject: claims.sub!,
    client_id: issued,
    ext_agent_host_id: a.hostId,
    id_token: t.id_token,
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    token_type: 'Bearer',
    expires_in: t.expires_in,
    scopes: t.scope.split(/\s+/),
    saved_at: new Date().toISOString(),
  };
  saveTokens(a.tokenPath, rec, a.root);
  return rec;
}

/** Opaque per-host id (UUIDv4 URI), persisted in the private store before the first sign-in and reused after. */
export function loadOrCreateHostId(tokenPath: string, root = homedir()): string {
  const hostPath = join(dirname(resolve(tokenPath)), 'host-id.txt');
  // The token record and the host id must never share a file, or registration would overwrite the id.
  if (resolve(tokenPath) === hostPath) throw new Error('E_STORE_COLLISION');
  const target = assertPrivateStore(hostPath, root);
  if (resolve(assertPrivateStore(tokenPath, root)) === target) throw new Error('E_STORE_COLLISION');
  let existing: string | undefined;
  try {
    existing = readFileSync(target, 'utf8').trim();
  } catch (e) {
    // Only a missing file means "no id yet"; any other failure must not mint a replacement id.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new Error('E_HOST_ID_READ', { cause: e });
  }
  if (existing !== undefined) {
    if (!HOST_ID_PATTERN.test(existing)) throw new Error('E_HOST_ID');
    return existing;
  }
  const id = `urn:uuid:${randomUUID()}`;
  const tmp = `${target}.tmp-${process.pid}`;
  writeFileSync(tmp, id, { mode: 0o600, flag: 'wx' });
  renameSync(tmp, target);
  return id;
}

async function register(tokenPath: string, hostId: string): Promise<void> {
  assertPrivateStore(tokenPath);
  const pkce = newPkce();
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));
  const server = await startCallbackServer(state);
  const url = authorizeUrl({
    clientId: DYNAMIC_CLIENT,
    hostId,
    redirectUri: server.redirectUri,
    state,
    nonce,
    challenge: pkce.challenge,
  });
  console.log(`Open this address in your browser and approve:\n${url}`);
  const callback = await server.result;
  server.close();
  const rec = await completeRegistration({
    tokenPath,
    hostId,
    pkce,
    state,
    nonce,
    redirectUri: server.redirectUri,
    callback,
  });
  console.log(JSON.stringify({ registered: true, clientId: rec.client_id, scopes: rec.scopes }));
}

export interface StreamOutcome {
  outcome: string;
  chars: number;
}

/**
 * Reads server-sent events (LF or CRLF boundaries). success only after response.completed; a failed, incomplete or error
 * event is terminal and cannot be overwritten by a later event. Returns fixed outcome codes and counts, never text.
 */
export async function readStream(
  body: ReadableStream<Uint8Array>,
  deadlineMs = STREAM_DEADLINE_MS,
): Promise<StreamOutcome> {
  const dec = new TextDecoder();
  let buf = '';
  let chars = 0;
  let outcome = 'E_STREAM_ENDED';
  let terminal = false;
  const reader = body.getReader();
  const timer = setTimeout(() => void reader.cancel().catch(() => undefined), deadlineMs);
  const code = (v: unknown): string =>
    (typeof v === 'string' ? v : 'unknown').replace(/[^a-z_0-9]/gi, '').slice(0, 60);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // Normalize the whole accumulated buffer, so a CR and LF split across chunks still pair up.
      buf = (buf + dec.decode(value, { stream: true })).replace(/\r\n/g, '\n');
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const ev = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = ev
          .split('\n')
          .find((l) => l.startsWith('data:'))
          ?.slice(5)
          .trim();
        if (!data || data === '[DONE]' || terminal) continue;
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
        else if (j.type === 'response.completed') {
          outcome = 'completed';
          terminal = true;
        } else if (j.type === 'response.failed') {
          outcome = `failed:${code(j.response?.error?.code)}`;
          terminal = true;
        } else if (j.type === 'response.incomplete') {
          outcome = 'incomplete';
          terminal = true;
        } else if (j.type === 'error') {
          outcome = `error:${code(j.error?.code)}`;
          terminal = true;
        }
      }
    }
  } finally {
    clearTimeout(timer);
  }
  return { outcome, chars };
}

export async function runProbe(
  tokenPath: string,
  model: string | undefined,
  appLimitClientId: string | undefined,
  f: FetchFn = fetch,
  root = homedir(),
): Promise<StreamOutcome> {
  let rec = loadTokens(tokenPath, root);
  if (!appLimitClientId || appLimitClientId !== rec.client_id)
    throw new Error('E_APP_LIMIT_UNCONFIRMED');
  const r = parseTokenResponse(
    await tokenCall(f, {
      grant_type: 'refresh_token',
      client_id: rec.client_id,
      refresh_token: rec.refresh_token,
      resource: API,
    }),
    rec.scopes.join(' '),
  );
  if (!hasPlanScope(r.scope)) throw new Error('E_PLAN_SCOPE_MISSING');
  rec = {
    ...rec,
    access_token: r.access_token,
    refresh_token: r.refresh_token ?? rec.refresh_token,
    expires_in: r.expires_in,
    scopes: r.scope.split(/\s+/),
    saved_at: new Date().toISOString(),
  };
  saveTokens(tokenPath, rec, root);
  const auth = { authorization: `Bearer ${rec.access_token}` };
  const ml = await f(`${API}/models`, { headers: auth, signal: AbortSignal.timeout(DEADLINE_MS) });
  if (!ml.ok) throw new Error(`E_MODELS_${ml.status}`);
  const models =
    ((await ml.json()) as { models?: { slug: string; visibility?: string }[] }).models ?? [];
  const slugs = models.filter((m) => m.visibility === 'list').map((m) => m.slug);
  console.log(JSON.stringify({ modelsListed: slugs }));
  const pick = model ?? slugs[0];
  if (!pick || !slugs.includes(pick)) throw new Error('E_MODEL_NOT_LISTED');
  const resp = await f(`${API}/responses`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: pick,
      store: false,
      stream: true,
      input: [{ role: 'user', content: 'Reply with the single word OK.' }],
    }),
    signal: AbortSignal.timeout(STREAM_DEADLINE_MS),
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
  return s;
}

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main(): Promise<void> {
  const cmd = process.argv[2];
  const tokenPath = arg('tokens');
  if (!tokenPath) throw new Error('--tokens <file under your home folder> is required');
  if (cmd === 'register') {
    await register(tokenPath, loadOrCreateHostId(tokenPath));
  } else if (cmd === 'probe') {
    await runProbe(tokenPath, arg('model'), arg('app-limit-set'));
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
