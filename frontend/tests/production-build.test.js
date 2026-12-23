import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { contentSecurityPolicy, readApiBaseUrl } from '../production-build.ts';

describe('Address of the API in a production build', () => {
  it('accepts an https address, a path on the same site, and localhost for trying it out', () => {
    for (const value of [
      'https://api.example.com/api/v1',
      '/api/v1',
      'http://localhost:4000/api/v1',
    ]) {
      assert.equal(readApiBaseUrl(value, false), value);
    }
  });

  it('refuses everything that would not work, or not safely', () => {
    const refused = [
      undefined,
      '',
      'api.example.com/api/v1',
      'http://api.example.com/api/v1',
      'https://api.example.com/api/v1/',
      'https://user:secret@api.example.com/api/v1',
      'https://api.example.com/api/v1?x=1',
      '//api.example.com/api/v1',
      '/',
    ];
    for (const value of refused) {
      assert.throws(() => readApiBaseUrl(value, false), /VITE_API_BASE_URL/, String(value));
    }
    assert.throws(() => readApiBaseUrl('http://localhost:4000/api/v1', true), /this computer/);
  });
});

describe('Security policy of the page', () => {
  it('allows requests to the API and nothing else outside the site', () => {
    const policy = contentSecurityPolicy('https://api.example.com/api/v1');
    assert.match(policy, /connect-src 'self' https:\/\/api\.example\.com;/);
    assert.match(contentSecurityPolicy('/api/v1'), /connect-src 'self';/);
    assert.match(policy, /default-src 'none'/);
    assert.doesNotMatch(policy, /unsafe|\*/);
  });
});

describe('vercel.json', () => {
  const { rewrites, headers } = JSON.parse(
    fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'),
  );

  it('answers pages with the app, but never missing files or API requests', () => {
    const [{ source, destination }] = rewrites;
    const pattern = new RegExp(`^${source}$`);
    assert.equal(destination, '/index.html');
    for (const path of ['/', '/login', '/o/harbor/deals/1', '/o/api/customers']) {
      assert.match(path, pattern);
    }
    for (const path of ['/assets/index-old.js', '/api/v1/customers']) {
      assert.doesNotMatch(path, pattern);
    }
  });

  it('does not let other sites show the app in a frame', () => {
    const all = Object.fromEntries(headers[0].headers.map(({ key, value }) => [key, value]));
    assert.equal(all['X-Frame-Options'], 'DENY');
    assert.equal(all['Content-Security-Policy'], "frame-ancestors 'none'");
  });
});
