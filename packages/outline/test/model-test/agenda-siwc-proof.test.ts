import { mkdtempSync, statSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  authorizeUrl,
  checkClaims,
  hasPlanScope,
  newPkce,
  parseCallback,
  readStream,
  saveTokens,
} from '../../eval/model-test/agenda-siwc-proof.js';

const stream = (events: string[]): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(new TextEncoder().encode(e));
      c.close();
    },
  });
const ev = (o: object): string => `data: ${JSON.stringify(o)}\n\n`;

describe('siwc proof helpers (no network)', () => {
  it('builds a PKCE S256 pair and the documented authorize URL', () => {
    const p = newPkce();
    expect(p.challenge).toBe(createHash('sha256').update(p.verifier).digest('base64url'));
    const u = new URL(
      authorizeUrl({
        clientId: 'dynamic_agent_client',
        hostId: 'h1',
        redirectUri: 'http://127.0.0.1:5555/auth/callback',
        state: 's',
        nonce: 'n',
        challenge: p.challenge,
      }),
    );
    expect(u.origin + u.pathname).toBe('https://auth.openai.com/api/accounts/authorize');
    expect(u.searchParams.get('ext_agent_host_id')).toBe('h1');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')).toContain('chatgpt.tokens.use.direct');
    expect(u.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:/);
    const again = new URL(
      authorizeUrl({
        clientId: 'oaiapp_x',
        hostId: 'h1',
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
    expect(
      parseCallback(new URLSearchParams('state=s&code=c&client_id=oaiapp_1&scope=a'), 's'),
    ).toMatchObject({ ok: true, code: 'c', clientId: 'oaiapp_1' });
  });

  it('validates ID token claims', () => {
    const good = {
      iss: 'https://auth.openai.com',
      aud: 'oaiapp_1',
      exp: 2000,
      nonce: 'n',
      sub: 'u',
    };
    expect(() => checkClaims(good, 'oaiapp_1', 'n', 1000)).not.toThrow();
    expect(() => checkClaims({ ...good, aud: 'other' }, 'oaiapp_1', 'n', 1000)).toThrow('E_ID_AUD');
    expect(() => checkClaims({ ...good, exp: 500 }, 'oaiapp_1', 'n', 1000)).toThrow('E_ID_EXP');
    expect(() => checkClaims({ ...good, nonce: 'z' }, 'oaiapp_1', 'n', 1000)).toThrow('E_ID_NONCE');
    expect(() =>
      checkClaims({ ...good, iss: 'https://evil.example' }, 'oaiapp_1', 'n', 1000),
    ).toThrow('E_ID_ISS');
  });

  it('requires the plan-use scope', () => {
    expect(hasPlanScope('openid chatgpt.tokens.use.direct')).toBe(true);
    expect(hasPlanScope('openid profile')).toBe(false);
    expect(hasPlanScope(undefined)).toBe(false);
  });

  it('counts success only after response.completed and never returns text', async () => {
    const ok = await readStream(
      stream([
        ev({ type: 'response.output_text.delta', delta: 'OK' }),
        ev({ type: 'response.completed' }),
      ]),
    );
    expect(ok).toEqual({ outcome: 'completed', chars: 2 });
    expect(
      (await readStream(stream([ev({ type: 'response.output_text.delta', delta: 'O' })]))).outcome,
    ).toBe('E_STREAM_ENDED');
    expect(
      (
        await readStream(
          stream([
            ev({
              type: 'response.failed',
              response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } },
            }),
          ]),
        )
      ).outcome,
    ).toBe('failed:subscription_sharing_usage_limit_exceeded');
    expect((await readStream(stream([ev({ type: 'response.incomplete' })]))).outcome).toBe(
      'incomplete',
    );
    expect((await readStream(stream([ev({ type: 'error', error: { code: 'x' } })]))).outcome).toBe(
      'error:x',
    );
  });

  it('writes the token file owner-only and refuses a path inside Git', () => {
    const d = mkdtempSync(join(tmpdir(), 'siwc-'));
    const p = join(d, 't', 'tokens.json');
    const rec = {
      issuer: 'i',
      subject: 's',
      client_id: 'c',
      ext_agent_host_id: 'h',
      id_token: 'a',
      access_token: 'b',
      refresh_token: 'r',
      token_type: 'Bearer',
      expires_in: 1,
      scopes: ['x'],
      saved_at: 'now',
    };
    saveTokens(p, rec);
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(p, 'utf8')).client_id).toBe('c');
    expect(existsSync(`${p}.tmp-${process.pid}`)).toBe(false);
    expect(() => saveTokens(join(process.cwd(), 'tokens-test.json'), rec)).toThrow();
  });
});
