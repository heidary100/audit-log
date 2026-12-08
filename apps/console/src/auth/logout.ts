/**
 * Custom RP-initiated logout form.
 *
 * `keycloak-js` `logout({ logoutMethod: 'POST' })` sends `id_token_hint`,
 * `client_id` and `post_logout_redirect_uri` but no logout `state`. M4
 * intentionally adds a one-time `state` as an extension, not a workaround for
 * an adapter defect (D-M4-07, task 3.8). The ID token stays only in the form
 * body; the console never logs or caches it.
 */

export interface LogoutFormFields {
  id_token_hint: string;
  post_logout_redirect_uri: string;
  state: string;
  client_id: string;
}

export interface BuildLogoutFieldsOptions {
  idToken: string;
  postLogoutRedirectUri: string;
  state: string;
  clientId: string;
}

/** Raised when logout is attempted without an in-memory ID token. */
export class LogoutIdTokenUnavailableError extends Error {
  constructor() {
    super('No ID token is available for logout.');
    this.name = 'LogoutIdTokenUnavailableError';
  }
}

export function buildLogoutFields(
  options: BuildLogoutFieldsOptions,
): LogoutFormFields {
  if (options.idToken.length === 0) throw new LogoutIdTokenUnavailableError();
  return {
    id_token_hint: options.idToken,
    post_logout_redirect_uri: options.postLogoutRedirectUri,
    state: options.state,
    client_id: options.clientId,
  };
}

/**
 * Create and submit a hidden top-level form POST.
 *
 * The one-shot `id_token_hint` field is cleared only after `form.submit()` has
 * been initiated, so the POST body is captured with the token present.
 */
export function submitLogoutForm(
  document: Document,
  endpoint: string,
  fields: LogoutFormFields,
): void {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = endpoint;
  form.style.display = 'none';
  form.setAttribute('aria-hidden', 'true');
  form.setAttribute('data-audit-console-logout', 'pending');

  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }

  document.body.appendChild(form);
  try {
    form.submit();
  } finally {
    // Even when `submit()` throws (for example a hardened browser or a test
    // double), never leave the one-shot ID token in the live DOM or the hidden
    // form attached. The fields were set as values (defaultValue stays empty),
    // so `reset()` clears them without another conditional branch. Navigation
    // may already be tearing the document down.
    form.reset();
    form.remove();
  }
}
