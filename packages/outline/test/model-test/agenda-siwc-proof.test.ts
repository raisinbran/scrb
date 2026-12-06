import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, createSign, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  authorizeUrl,
  checkClaims,
  completeRegistration,
  hasPlanScope,
  HOST_ID_PATTERN,
  loadOrCreateHostId,
  loadTokens,
  newPkce,
  parseCallback,
  parseTokenResponse,
  readStream,
  runProbe,
  saveTokens,
  startCallbackServer,
  type TokenRecord,
} from '../../eval/model-test/agenda-siwc-proof.js';

const HOST = 'urn:uuid:123e4567-e89b-42d3-a456-426614174000';
const posix = process.platform !== 'win32';
const enc = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');
const stream = (events: string[]): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(new TextEncoder().encode(e));
      c.close();
    },
  });
const ev = (o: object, eol = '\n'): string => `data: ${JSON.stringify(o)}${eol}${eol}`;
const json = (o: unknown, status = 200): Response =>
  new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

const ISS = 'https://auth.openai.com';
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
function idToken(claims: object, key = keys.privateKey): string {
  const signed = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc(claims)}`;
  const sig = createSign('RSA-SHA256').update(signed).sign(key).toString('base64url');
  return `${signed}.${sig}`;
}
const store = (): { root: string; path: string } => {
  const root = mkdtempSync(join(tmpdir(), 'siwc-'));
  return { root, path: join(root, 'creds', 'tokens.json') };
};

describe('siwc proof helpers (no network)', () => {
  it('rejects a host id that is not one of the documented formats', () => {
    expect(() =>
      authorizeUrl({
        clientId: 'dynamic_agent_client',
        hostId: 'scribe-dev-abc',
        redirectUri: 'http://127.0.0.1:1/auth/callback',
        state: 's',
        nonce: 'n',
        challenge: 'c',
      }),
    ).toThrow('E_HOST_ID');
  });

  it('builds a PKCE S256 pair and the documented authorize URL', () => {
    const p = newPkce();
    expect(p.challenge).toBe(createHash('sha256').update(p.verifier).digest('base64url'));
    const u = new URL(
      authorizeUrl({
        clientId: 'dynamic_agent_client',
        hostId: HOST,
        redirectUri: 'http://127.0.0.1:5555/auth/callback',
        state: 's',
        nonce: 'n',
        challenge: p.challenge,
      }),
    );
    expect(u.origin + u.pathname).toBe('https://auth.openai.com/api/accounts/authorize');
    expect(u.searchParams.get('ext_agent_host_id')).toBe(HOST);
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')).toContain('chatgpt.tokens.use.direct');
    const again = new URL(
      authorizeUrl({
        clientId: 'oaiapp_x',
        hostId: HOST,
        redirectUri: 'http://127.0.0.1:1/auth/callback',
        state: 's',
        nonce: 'n',
        challenge: 'c',
      }),
    );
    expect(again.searchParams.has('agent_name_hint')).toBe(false);
  });

  it('checks state before anything else and never returns a code on denial', () => {
    expect(parseCallback(new URLSearchParams('state=x&code=c'), 's')).toEqual({
      ok: false,
      error: 'E_STATE',
    });
    expect(parseCallback(new URLSearchParams('state=s&error=access_denied&code=c'), 's')).toEqual({
      ok: false,
      error: 'E_DENIED',
    });
    expect(parseCallback(new URLSearchParams('state=s'), 's')).toEqual({
      ok: false,
      error: 'E_NO_CODE',
    });
  });

  it('validates ID token claims against the trusted issuer', () => {
    const good = { iss: ISS, aud: 'oaiapp_1', exp: 2000, nonce: 'n', sub: 'u' };
    expect(() => checkClaims(good, 'oaiapp_1', 'n', ISS, 1000)).not.toThrow();
    expect(() => checkClaims({ ...good, aud: 'x' }, 'oaiapp_1', 'n', ISS, 1000)).toThrow(
      'E_ID_AUD',
    );
    expect(() => checkClaims({ ...good, exp: 500 }, 'oaiapp_1', 'n', ISS, 1000)).toThrow(
      'E_ID_EXP',
    );
    expect(() => checkClaims({ ...good, nonce: 'z' }, 'oaiapp_1', 'n', ISS, 1000)).toThrow(
      'E_ID_NONCE',
    );
    expect(() =>
      checkClaims(
        { ...good, iss: 'https://auth.openai.com.evil.example' },
        'oaiapp_1',
        'n',
        ISS,
        1000,
      ),
    ).toThrow('E_ID_ISS');
  });

  it('rejects token responses with missing fields instead of coercing them', () => {
    expect(() => parseTokenResponse({ access_token: 'a', expires_in: 5 })).toThrow('E_TOKEN_SHAPE');
    expect(() => parseTokenResponse({ expires_in: 5, scope: 's' })).toThrow('E_TOKEN_SHAPE');
    expect(() => parseTokenResponse({ access_token: 'a', scope: 's' })).toThrow('E_TOKEN_SHAPE');
    expect(parseTokenResponse({ access_token: 'a', expires_in: 5, scope: 'x y' }).scope).toBe(
      'x y',
    );
    expect(hasPlanScope('openid chatgpt.tokens.use.direct')).toBe(true);
    expect(hasPlanScope('openid profile')).toBe(false);
  });

  it('reads CRLF events and keeps failed/incomplete terminal', async () => {
    const d = ev({ type: 'response.output_text.delta', delta: 'OK' }, '\r\n');
    expect(await readStream(stream([d, ev({ type: 'response.completed' }, '\r\n')]))).toEqual({
      outcome: 'completed',
      chars: 2,
    });
    expect(
      (await readStream(stream([ev({ type: 'response.output_text.delta', delta: 'O' })]))).outcome,
    ).toBe('E_STREAM_ENDED');
    const failedThenDone = await readStream(
      stream([
        ev({
          type: 'response.failed',
          response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } },
        }),
        ev({ type: 'response.completed' }),
      ]),
    );
    expect(failedThenDone.outcome).toBe('failed:subscription_sharing_usage_limit_exceeded');
    expect(
      (
        await readStream(
          stream([ev({ type: 'response.incomplete' }), ev({ type: 'response.completed' })]),
        )
      ).outcome,
    ).toBe('incomplete');
    expect((await readStream(stream([ev({ type: 'error', error: { code: 'x' } })]))).outcome).toBe(
      'error:x',
    );
  });

  it('recognizes a completed event fragmented at every byte boundary, CRLF included', async () => {
    const raw = new TextEncoder().encode(
      ev({ type: 'response.output_text.delta', delta: 'OK' }, '\r\n') +
        ev({ type: 'response.completed' }, '\r\n'),
    );
    const bytes = new ReadableStream<Uint8Array>({
      start(c) {
        for (const b of raw) c.enqueue(new Uint8Array([b]));
        c.close();
      },
    });
    expect(await readStream(bytes)).toEqual({ outcome: 'completed', chars: 2 });
  });

  it('gives up on a stalled stream at the deadline', async () => {
    const stalled = new ReadableStream<Uint8Array>({ start() {} });
    const r = await readStream(stalled, 50);
    expect(r.outcome).toBe('E_STREAM_ENDED');
  });
});

describe.runIf(posix)('credential store (POSIX)', () => {
  const rec: TokenRecord = {
    issuer: ISS,
    subject: 's',
    client_id: 'oaiapp_1',
    ext_agent_host_id: 'h',
    id_token: 'i',
    access_token: 'a',
    refresh_token: 'r',
    token_type: 'Bearer',
    expires_in: 1,
    scopes: ['x'],
    saved_at: 'now',
  };

  it('writes owner-only in a private directory and round-trips', () => {
    const { root, path } = store();
    saveTokens(path, rec, root);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(root, 'creds')).mode & 0o077).toBe(0);
    expect(loadTokens(path, root).client_id).toBe('oaiapp_1');
    expect(existsSync(`${path}.tmp-${process.pid}`)).toBe(false);
  });

  it('validates the root itself and requires a private child directory', () => {
    const { root } = store();
    expect(() => saveTokens(join(root, 'tokens.json'), rec, root)).toThrow('E_STORE_LOCATION');
    chmodSync(root, 0o777);
    expect(() => saveTokens(join(root, 'creds', 'tokens.json'), rec, root)).toThrow('E_STORE_DIR');
    expect(existsSync(join(root, 'creds'))).toBe(false);
    chmodSync(root, 0o775);
    expect(() => saveTokens(join(root, 'creds', 'tokens.json'), rec, root)).toThrow('E_STORE_DIR');
    chmodSync(root, 0o755);
    saveTokens(join(root, 'creds', 'tokens.json'), rec, root);
  });

  it('creates a UUID-URI host id once, persists it privately and rejects malformed ids', () => {
    const { root, path } = store();
    const a = loadOrCreateHostId(path, root);
    expect(a).toMatch(HOST_ID_PATTERN);
    expect(a.startsWith('urn:uuid:')).toBe(true);
    expect(loadOrCreateHostId(path, root)).toBe(a);
    expect(statSync(join(root, 'creds', 'host-id.txt')).mode & 0o777).toBe(0o600);
    writeFileSync(join(root, 'creds', 'host-id.txt'), 'scribe-dev-abc', { mode: 0o600 });
    expect(() => loadOrCreateHostId(path, root)).toThrow('E_HOST_ID');
  });

  it('never replaces an unreadable host id and refuses a token path that collides with it', () => {
    const { root, path } = store();
    const a = loadOrCreateHostId(path, root);
    const hostFile = join(root, 'creds', 'host-id.txt');
    expect(() => loadOrCreateHostId(join(root, 'creds', 'host-id.txt'), root)).toThrow(
      'E_STORE_COLLISION',
    );
    expect(readFileSync(hostFile, 'utf8')).toBe(a);
    if (process.getuid?.() !== 0) {
      chmodSync(hostFile, 0o200);
      expect(() => loadOrCreateHostId(path, root)).toThrow('E_HOST_ID_READ');
      chmodSync(hostFile, 0o600);
      expect(readFileSync(hostFile, 'utf8')).toBe(a);
    }
  });

  it('refuses a linked ancestor that points to an outside private directory, creating nothing there', () => {
    const { root } = store();
    const outside = mkdtempSync(join(tmpdir(), 'siwc-out-'));
    mkdirSync(join(outside, 'creds'), { mode: 0o700 });
    chmodSync(join(outside, 'creds'), 0o700);
    symlinkSync(outside, join(root, 'link'));
    const p = join(root, 'link', 'creds', 'tokens.json');
    expect(() => saveTokens(p, rec, root)).toThrow('E_STORE_DIR');
    expect(existsSync(join(outside, 'creds', 'tokens.json'))).toBe(false);
    expect(() => loadTokens(p, root)).toThrow('E_STORE_DIR');
    const fresh = join(root, 'link', 'newdir', 'tokens.json');
    expect(() => saveTokens(fresh, rec, root)).toThrow('E_STORE_DIR');
    expect(existsSync(join(outside, 'newdir'))).toBe(false);
  });

  it('refuses locations outside the root or inside Git, linked files, loose modes and bad shapes', () => {
    const { root, path } = store();
    expect(() => saveTokens(join(tmpdir(), 'elsewhere', 't.json'), rec, root)).toThrow(
      'E_STORE_LOCATION',
    );
    expect(() => saveTokens(join(process.cwd(), 'tokens-test.json'), rec, process.cwd())).toThrow();
    saveTokens(path, rec, root);
    chmodSync(path, 0o644);
    expect(() => loadTokens(path, root)).toThrow('E_STORE_FILE');
    chmodSync(path, 0o600);
    writeFileSync(path, JSON.stringify({ client_id: 'x' }));
    expect(() => loadTokens(path, root)).toThrow('E_STORE_SHAPE');
    const link = join(root, 'creds', 'link.json');
    symlinkSync(path, link);
    expect(() => loadTokens(link, root)).toThrow('E_STORE_FILE');
    const loose = join(root, 'loose');
    mkdirSync(loose, { mode: 0o755 });
    chmodSync(loose, 0o755);
    expect(() => saveTokens(join(loose, 't.json'), rec, root)).toThrow('E_STORE_DIR');
  });
});

describe.runIf(posix)('registration and probe with fake network', () => {
  const claims = (over: object = {}): object => ({
    iss: ISS,
    aud: 'oaiapp_1',
    exp: Math.floor(Date.now() / 1000) + 600,
    nonce: 'n1',
    sub: 'user-1',
    ...over,
  });
  const fakeFetch = (id: string, tokenBody: object = {}, plan = true) =>
    (async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const u = String(url);
      if (u.endsWith('/.well-known/openid-configuration'))
        return json({ issuer: ISS, jwks_uri: `${ISS}/jwks` });
      if (u === `${ISS}/jwks`) return json({ keys: [jwk] });
      if (u.endsWith('/oauth/token')) {
        const body = new URLSearchParams(String(init?.body));
        seen.push(Object.fromEntries(body));
        return json({
          id_token: id,
          access_token: 'acc',
          refresh_token: 'ref',
          expires_in: 3600,
          scope: plan ? 'openid chatgpt.tokens.use.direct' : 'openid',
          ...tokenBody,
        });
      }
      if (u.endsWith('/models'))
        return json({
          models: [
            { slug: 'm1', visibility: 'list' },
            { slug: 'hidden', visibility: 'hide' },
          ],
        });
      if (u.endsWith('/responses')) {
        const b = JSON.parse(String(init?.body));
        seen.push({ store: String(b.store), stream: String(b.stream), model: b.model });
        return new Response(
          stream([
            ev({ type: 'response.output_text.delta', delta: 'OK' }),
            ev({ type: 'response.completed' }),
          ]),
        );
      }
      return json({}, 404);
    }) as typeof fetch;
  let seen: Record<string, string>[] = [];

  it('exchanges with the exact redirect URI captured at listen time, through a real loopback callback', async () => {
    seen = [];
    const { root, path } = store();
    const state = 'st1';
    const srv = await startCallbackServer(state, 5000);
    expect(srv.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:[1-9]\d*\/auth\/callback$/);
    const hit = await fetch(
      `${srv.redirectUri}?state=${state}&code=abc&client_id=oaiapp_1&scope=openid`,
    );
    expect(hit.status).toBe(200);
    const cb = await srv.result;
    const rec = await completeRegistration({
      f: fakeFetch(idToken(claims())),
      tokenPath: path,
      root,
      hostId: 'h',
      pkce: newPkce(),
      state,
      nonce: 'n1',
      redirectUri: srv.redirectUri,
      callback: cb,
    });
    expect(seen[0]?.redirect_uri).toBe(srv.redirectUri);
    expect(seen[0]?.client_id).toBe('oaiapp_1');
    expect(rec.scopes).toContain('chatgpt.tokens.use.direct');
    expect(loadTokens(path, root).subject).toBe('user-1');
  });

  it('refuses a denied callback, a state mismatch, a forged signature, a missing plan scope and a missing token', async () => {
    const { root, path } = store();
    const base = {
      tokenPath: path,
      root,
      hostId: 'h',
      pkce: newPkce(),
      state: 's',
      nonce: 'n1',
      redirectUri: 'http://127.0.0.1:1/auth/callback',
    };
    const ok = { ok: true as const, code: 'c', clientId: 'oaiapp_1', scope: 'openid' };
    await expect(
      completeRegistration({ ...base, callback: { ok: false, error: 'E_DENIED' } }),
    ).rejects.toThrow('E_DENIED');
    const srv = await startCallbackServer('right', 5000);
    await fetch(`${srv.redirectUri}?state=wrong&code=c`);
    expect(await srv.result).toEqual({ ok: false, error: 'E_STATE' });
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
    await expect(
      completeRegistration({
        ...base,
        f: fakeFetch(idToken(claims(), other.privateKey)),
        callback: ok,
      }),
    ).rejects.toThrow('E_ID_SIG');
    await expect(
      completeRegistration({ ...base, f: fakeFetch(idToken(claims()), {}, false), callback: ok }),
    ).rejects.toThrow('E_PLAN_SCOPE_MISSING');
    await expect(
      completeRegistration({
        ...base,
        f: fakeFetch(idToken(claims()), { access_token: undefined }),
        callback: ok,
      }),
    ).rejects.toThrow('E_TOKEN_SHAPE');
    await expect(
      completeRegistration({
        ...base,
        f: fakeFetch(idToken(claims({ iss: 'https://evil.example' }))),
        callback: ok,
      }),
    ).rejects.toThrow('E_ID_ISS');
    expect(existsSync(path)).toBe(false);
  });

  it('probe refreshes, lists models, sends one store:false stream:true request, and needs the registered client id', async () => {
    seen = [];
    const { root, path } = store();
    const srvState = 's';
    await completeRegistration({
      f: fakeFetch(idToken(claims())),
      tokenPath: path,
      root,
      hostId: 'h',
      pkce: newPkce(),
      state: srvState,
      nonce: 'n1',
      redirectUri: 'http://127.0.0.1:1/auth/callback',
      callback: { ok: true, code: 'c', clientId: 'oaiapp_1', scope: 'openid' },
    });
    seen = [];
    await expect(runProbe(path, undefined, undefined, fakeFetch(''), root)).rejects.toThrow(
      'E_APP_LIMIT_UNCONFIRMED',
    );
    await expect(runProbe(path, undefined, 'oaiapp_other', fakeFetch(''), root)).rejects.toThrow(
      'E_APP_LIMIT_UNCONFIRMED',
    );
    expect(seen).toEqual([]);
    const r = await runProbe(path, undefined, 'oaiapp_1', fakeFetch(''), root);
    expect(r).toEqual({ outcome: 'completed', chars: 2 });
    expect(seen.find((x) => x.grant_type === 'refresh_token')?.client_id).toBe('oaiapp_1');
    expect(seen.find((x) => x.model)).toMatchObject({
      store: 'false',
      stream: 'true',
      model: 'm1',
    });
    expect(readFileSync(path, 'utf8')).toContain('"refresh_token":"ref"');
  });
});
