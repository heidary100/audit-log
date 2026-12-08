import type { APIRequestContext, APIResponse } from '@playwright/test';

export interface GetOptions {
  readonly timeout?: number;
  readonly maxRedirects?: number;
}

/**
 * GET a prerequisite URL and turn connection failures into actionable errors.
 * Playwright's default error for `ECONNREFUSED` is accurate but does not say
 * which isolated service the operator must start.
 */
export async function getOrFail(
  request: APIRequestContext,
  url: string,
  what: string,
  options: GetOptions = {},
): Promise<APIResponse> {
  const requestOptions: { timeout: number; maxRedirects?: number } = {
    timeout: options.timeout ?? 10_000,
  };
  if (options.maxRedirects !== undefined) {
    requestOptions.maxRedirects = options.maxRedirects;
  }

  try {
    return await request.get(url, requestOptions);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${what} is not reachable at ${url}. ` +
        'Start the isolated development stack (PostgreSQL 5433, RabbitMQ 5672, ' +
        'Keycloak 8180) and let the Playwright webServer entries start the API, ' +
        `ingestion consumer and console. Original error: ${message}`,
    );
  }
}
