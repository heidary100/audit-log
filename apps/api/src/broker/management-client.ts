export interface ManagementClient {
  put(path: string, body: Record<string, unknown>): Promise<void>;
  post(path: string, body: Record<string, unknown>): Promise<void>;
  delete(path: string): Promise<void>;
  get<T>(path: string): Promise<T | undefined>;
}

type FetchFunction = typeof fetch;

function authorization(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
}

/**
 * Thin RabbitMQ management API client used only by operator bootstrap/test
 * procedures. The runtime consumer never receives management credentials.
 */
export class HttpManagementClient implements ManagementClient {
  private readonly baseUrl: string;
  private readonly auth: string;
  private readonly fetchFn: FetchFunction;

  constructor(
    baseUrl: string,
    username: string,
    password: string,
    fetchFn: FetchFunction = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.auth = authorization(username, password);
    this.fetchFn = fetchFn;
  }

  private async request(
    method: 'PUT' | 'POST' | 'DELETE' | 'GET',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<Response> {
    const response = await this.fetchFn(`${this.baseUrl}${path}`, {
      method,
      headers: {
        authorization: this.auth,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (method === 'GET' && response.status === 404) {
      return response;
    }
    if (!response.ok) {
      throw new Error(
        `RabbitMQ management ${method} ${path} failed with HTTP ${response.status}`,
      );
    }
    return response;
  }

  async put(path: string, body: Record<string, unknown>): Promise<void> {
    await this.request('PUT', path, body);
  }

  async post(path: string, body: Record<string, unknown>): Promise<void> {
    await this.request('POST', path, body);
  }

  async delete(path: string): Promise<void> {
    await this.request('DELETE', path);
  }

  async get<T>(path: string): Promise<T | undefined> {
    const response = await this.request('GET', path);
    if (response.status === 404) {
      return undefined;
    }
    return (await response.json()) as T;
  }
}
