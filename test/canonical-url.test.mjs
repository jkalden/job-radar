import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalUrl, hostOf } from '../src/lib/canonical-url.js';

test('removes tracking parameters, fragment and trailing slash', () => {
  assert.equal(
    canonicalUrl('https://jobs.example.com/view/123/?utm_source=mail&utm_campaign=x&gclid=abc#apply'),
    'https://jobs.example.com/view/123',
  );
  assert.equal(canonicalUrl('https://jobs.example.com/view/123?refId=1&trackingId=2&trk=3'), 'https://jobs.example.com/view/123');
});

test('keeps meaningful parameters and sorts them', () => {
  assert.equal(
    canonicalUrl('https://jobs.example.com/search?b=2&UTM_Medium=x&a=1'),
    'https://jobs.example.com/search?a=1&b=2',
  );
  assert.equal(canonicalUrl('https://jobs.example.com/viewjob?jk=abc123&src=alert'), 'https://jobs.example.com/viewjob?jk=abc123');
});

test('normalizes host, default port and credentials', () => {
  assert.equal(canonicalUrl('  HTTPS://Jobs.Example.com:443/a  '), 'https://jobs.example.com/a');
  assert.equal(canonicalUrl('https://someone:hunter2@jobs.example.com/a'), 'https://jobs.example.com/a');
  assert.equal(canonicalUrl('https://jobs.example.com'), 'https://jobs.example.com/');
});

test('same posting with different tracking gives the same URL', () => {
  const a = canonicalUrl('https://jobs.example.com/view/123/?utm_source=a');
  const b = canonicalUrl('https://jobs.example.com/view/123#top');
  assert.equal(a, b);
});

test('rejects everything that is not an http(s) URL', () => {
  for (const value of ['', '   ', 'not a url', 'javascript:alert(1)', 'mailto:hr@example.com', 'ftp://example.com/a', null, undefined, 42]) {
    assert.equal(canonicalUrl(value), null);
  }
});

test('hostOf gives the lowercased host without port, or null', () => {
  assert.equal(hostOf('https://Jobs.Example.COM:8443/a?b#c'), 'jobs.example.com');
  assert.equal(hostOf('http://example.org'), 'example.org');
  assert.equal(hostOf('ftp://example.org/x'), null);
  assert.equal(hostOf(undefined), null);
});
