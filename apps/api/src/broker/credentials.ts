export interface BrokerCredentials {
  readonly username: string;
  readonly password: string;
}

/** Parse an AMQP operator/producer URL and enforce the exact account name. */
export function parseBrokerAccountUrl(raw: string, expectedUsername: string): BrokerCredentials {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Broker URL must be valid for ${expectedUsername}`);
  }
  if (url.protocol !== 'amqp:' && url.protocol !== 'amqps:') {
    throw new Error('Broker URL must use the amqp: or amqps: protocol');
  }
  const username = decodeURIComponent(url.username);
  if (username !== expectedUsername) {
    throw new Error(`Broker URL must authenticate as exactly ${expectedUsername}`);
  }
  const password = decodeURIComponent(url.password);
  if (password === '') {
    throw new Error(`Broker URL for ${expectedUsername} must include a password`);
  }
  return { username, password };
}
