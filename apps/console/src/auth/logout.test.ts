import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LogoutIdTokenUnavailableError,
  buildLogoutFields,
  submitLogoutForm,
} from './logout.js';

const ENDPOINT =
  'http://127.0.0.1:8180/realms/audit-dev/protocol/openid-connect/logout';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('buildLogoutFields', () => {
  it('builds the exact form body including the OIDC client id', () => {
    expect(
      buildLogoutFields({
        idToken: 'id-token-value',
        postLogoutRedirectUri: 'http://127.0.0.1:5174/',
        state: 'state-value',
        clientId: 'audit-console',
      }),
    ).toEqual({
      id_token_hint: 'id-token-value',
      post_logout_redirect_uri: 'http://127.0.0.1:5174/',
      state: 'state-value',
      client_id: 'audit-console',
    });
  });

  it('never uses the API audience as client_id', () => {
    const fields = buildLogoutFields({
      idToken: 'id',
      postLogoutRedirectUri: 'http://127.0.0.1:5174/',
      state: 's',
      clientId: 'audit-console',
    });
    expect(fields.client_id).not.toBe('audit-service');
  });

  it('fails without an in-memory ID token', () => {
    expect(() =>
      buildLogoutFields({
        idToken: '',
        postLogoutRedirectUri: 'http://127.0.0.1:5174/',
        state: 's',
        clientId: 'audit-console',
      }),
    ).toThrow(LogoutIdTokenUnavailableError);
  });
});

describe('submitLogoutForm', () => {
  it('submits a top-level POST with the ID token in the body only', () => {
    let captured: {
      method: string;
      action: string;
      fields: Record<string, string>;
      idTokenValueAtSubmit: string | null;
    } | null = null;

    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(
      function (this: HTMLFormElement) {
        const formData = new FormData(this);
        const fields: Record<string, string> = {};
        for (const [name, value] of formData.entries()) {
          fields[name] = String(value);
        }
        captured = {
          method: this.method,
          action: this.action,
          fields,
          idTokenValueAtSubmit: formData.get('id_token_hint') as string | null,
        };
      },
    );

    submitLogoutForm(document, ENDPOINT, {
      id_token_hint: 'id-token-value',
      post_logout_redirect_uri: 'http://127.0.0.1:5174/',
      state: 'state-value',
      client_id: 'audit-console',
    });

    expect(captured).not.toBeNull();
    const submitted = captured as unknown as {
      method: string;
      action: string;
      fields: Record<string, string>;
      idTokenValueAtSubmit: string | null;
    };
    expect(submitted.method).toBe('post');
    expect(submitted.action).toBe(ENDPOINT);
    expect(submitted.fields).toEqual({
      id_token_hint: 'id-token-value',
      post_logout_redirect_uri: 'http://127.0.0.1:5174/',
      state: 'state-value',
      client_id: 'audit-console',
    });
    expect(submitted.idTokenValueAtSubmit).toBe('id-token-value');

    // The one-shot field is cleared and the form removed only after submit.
    expect(document.body.querySelector('form')).toBeNull();
  });

  it('removes the submitted form and one-shot input', () => {
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined);

    submitLogoutForm(document, ENDPOINT, {
      id_token_hint: 'secret-id-token',
      post_logout_redirect_uri: 'http://127.0.0.1:5174/',
      state: 's',
      client_id: 'audit-console',
    });

    expect(document.body.innerHTML).not.toContain('secret-id-token');
  });

  it('removes the form and ID token even when submit throws', () => {
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {
      throw new Error('submit blocked');
    });

    expect(() =>
      submitLogoutForm(document, ENDPOINT, {
        id_token_hint: 'secret-id-token',
        post_logout_redirect_uri: 'http://127.0.0.1:5174/',
        state: 's',
        client_id: 'audit-console',
      }),
    ).toThrow('submit blocked');

    expect(document.querySelector('[data-audit-console-logout]')).toBeNull();
    expect(document.querySelector('input[name="id_token_hint"]')).toBeNull();
    expect(document.body.innerHTML).not.toContain('secret-id-token');
  });

  it('does not put any field in the action URL', () => {
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(
      function (this: HTMLFormElement) {
        expect(this.action).toBe(ENDPOINT);
        expect(this.action).not.toContain('id_token');
        expect(this.action).not.toContain('state=');
      },
    );

    submitLogoutForm(document, ENDPOINT, {
      id_token_hint: 'id-token',
      post_logout_redirect_uri: 'http://127.0.0.1:5174/',
      state: 'state',
      client_id: 'audit-console',
    });
  });
});
