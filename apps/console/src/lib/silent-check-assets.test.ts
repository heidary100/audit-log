import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function readPublicFile(name: string): string {
  // Vitest runs with the console package as its working directory.
  return readFileSync(join(process.cwd(), 'public', name), 'utf8');
}

describe('silent-check SSO assets', () => {
  it('loads an external same-origin script', () => {
    const html = readPublicFile('silent-check-sso.html');
    expect(html).toContain('<script src="/silent-check-sso.js"></script>');
    expect(html).not.toMatch(/<script(?![^>]*src=)/);
  });

  it('posts the location to the exact same origin and never to "*"', () => {
    const script = readPublicFile('silent-check-sso.js');
    expect(script).toContain(
      'parent.postMessage(location.href, location.origin);',
    );
    expect(script).not.toContain("'*'");
    expect(script).not.toContain('"*"');
  });
});
