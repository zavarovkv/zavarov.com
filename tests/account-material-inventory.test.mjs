import assert from 'node:assert/strict';
import test from 'node:test';
import { materialInventory } from '../account/function/material-inventory.mjs';
import { materialsTable } from '../account/function/event-pages.mjs';

test('inventory groups a URL by distinct event, preserves separate uploads and marks unknown dates', () => {
  const url = 'https://example.org/';
  const file = { id: 'pdf', name: 'План + заметки.pdf', size: 162337 };
  const first = { id: 'one', files: [file], links: [{ url, title: '<Обзор>', added: 200 }, { url, title: '', added: 200 }] };
  const second = { id: 'two', files: [file], links: [{ url, title: '', added: 100 }] };
  const objects = [first, second].map((event, i) => ({ key: 'events/' + event.id + '/pdf/' + file.name, added: 300 + i, size: i === 0 ? 1234567 : null }));
  const items = [{ id: 'private', title: 'Private', objectKey: 'objects/sha256/example' }];
  const calculate = () => materialInventory([first, second], items, [...objects, { key: items[0].objectKey, added: 250, size: 0 }], 'ru');
  const rows = calculate();
  assert.deepEqual(rows.map(row => [row.title, row.events, row.added]), [
    [file.name, 1, 301], [file.name, 1, 300], ['Private', 0, 250], ['<Обзор>', 2, 100],
  ]);
  assert.match(rows[2].path, /^\/profile\/materials\/private$/);
  assert.deepEqual(rows.map(row => row.size), [162337, 1234567, 0, null]);
  for (const [lang, expected] of [['ru', ['0,16', '1,23', '0', '—']], ['en', ['0.16', '1.23', '0', '—']]]) {
    const sizes = [...materialsTable(rows, lang).matchAll(/<td class="beauty-align-end beauty-nowrap">([^<]+)<\/td><td/g)];
    assert.deepEqual(sizes.map(match => match[1]), expected);
  }
  assert.match(materialsTable(rows, 'ru'), /&lt;Обзор&gt;/);
  delete second.links[0].added;
  assert.equal(calculate().at(-1).added, null);
});

// The account CI job installs the private function package, including its XML parser.
test('storage listing decodes Yandex keys, paginates, shares cache reads, and retries failed pages',
  { skip: !process.env.ACCOUNT_TEST_DOCAPI }, async t => {
    const { listMaterialObjects } = await import('../account/function/storage-inventory.mjs');
    let reads = 0;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      reads++;
      assert.equal(options.headers.Authorization, 'Bearer access');
      assert.equal(url.searchParams.get('list-type'), '2');
      const cursor = url.searchParams.get('continuation-token');
      if (cursor && reads === 2) return new Response('', { status: 503 });
      if (cursor) assert.equal(cursor, 'abc+&=');
      const entry = cursor ? 'two.pdf' : '%D0%90+%2B+%26+%25.pdf';
      return new Response(`<ListBucketResult><EncodingType>url</EncodingType><Contents>
        <Key>events%2F${entry}</Key><LastModified>2026-12-01T22:00:00Z</LastModified><Size>${cursor ? 0 : 162337}</Size></Contents>
        <IsTruncated>${!cursor}</IsTruncated>${cursor ? '' : '<NextContinuationToken>abc+&amp;=</NextContinuationToken>'}</ListBucketResult>`);
    });
    const list = () => listMaterialObjects('test-inventory', 'access');
    await assert.rejects(list(), /503/);
    const [objects, same] = await Promise.all([list(), list()]);
    assert.deepEqual(objects.map(object => object.key), ['events/А + & %.pdf', 'events/two.pdf']);
    assert.equal(objects[0].added, Date.parse('2026-12-01T22:00:00Z'));
    assert.deepEqual(objects.map(object => object.size), [162337, 0]);
    assert.equal(objects, same);
    assert.equal(await list(), objects);
    assert.equal(reads, 4);
  });
