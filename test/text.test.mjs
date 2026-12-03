import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeEntities, fold, htmlToText, squash } from '../src/lib/text.js';

test('squash collapses whitespace and tolerates non-strings', () => {
  assert.equal(squash('  AI \n\t Engineer  '), 'AI Engineer');
  assert.equal(squash(undefined), '');
  assert.equal(squash(42), '');
});

test('decodeEntities handles named and numeric entities in one pass', () => {
  assert.equal(decodeEntities('n8n &amp; Python f&uuml;r 50.000&nbsp;&euro;'), 'n8n & Python für 50.000 €');
  assert.equal(decodeEntities('f&#252;r &#x41;'), 'für A');
  // One pass only: an escaped entity stays escaped once.
  assert.equal(decodeEntities('&amp;lt;'), '&lt;');
  // Unknown names are left alone, including names that exist on Object.prototype.
  assert.equal(decodeEntities('&bogus; &constructor;'), '&bogus; &constructor;');
});

test('htmlToText keeps structure as line breaks and drops scripts', () => {
  const html = '<h2>Aufgaben</h2>\n<ul><li>Workflows bauen</li><li>APIs &amp; LLMs</li></ul><p>100&nbsp;% remote</p><script>alert(1)</script>';
  assert.equal(htmlToText(html), 'Aufgaben\n\n- Workflows bauen\n\n- APIs & LLMs\n\n100 % remote');
  assert.equal(htmlToText(null), '');
});

test('fold makes spelling variants comparable', () => {
  assert.equal(fold('Müller'), fold('Mueller'));
  assert.equal(fold('Straße'), 'strasse');
  assert.equal(fold('Café  Crème'), 'cafe creme');
  // Decomposed "ä" (a + combining diaeresis) is treated like the single character.
  assert.equal(fold('Bär'), 'baer');
});

test('htmlToText also removes markup that arrives entity-encoded', () => {
  const encoded = '&lt;div class=&quot;intro&quot;&gt;&lt;p&gt;Wir bauen &amp;amp; automatisieren&lt;/p&gt;&lt;ul&gt;&lt;li&gt;n8n&lt;/li&gt;&lt;/ul&gt;&lt;/div&gt;';
  assert.equal(htmlToText(encoded), 'Wir bauen & automatisieren\n\n- n8n');
  // An encoded comparison stays text.
  assert.equal(htmlToText('<p>Score a &lt; b</p>'), 'Score a < b');
});
