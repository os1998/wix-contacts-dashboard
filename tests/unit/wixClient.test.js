/**
 * Tests for server/wixClient.js.
 * A fake `fetch` records what WOULD be sent to Wix and returns fake answers,
 * so we can check URLs, headers and bodies without calling the real Wix.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createWixClient, WixApiError } = require('../../server/wixClient');
const { CONTACT_ID, makeLogger, wixContact } = require('./helpers');

const BASE = 'https://www.wixapis.com/contacts/v5/contacts';
const API_KEY = 'test-api-key-should-never-leak';
const SITE_ID = 'test-site-id';

function setup(responder) {
  const requests = [];
  const logger = makeLogger();
  const fetchImpl = async (url, options) => {
    requests.push({ url, options, body: options.body ? JSON.parse(options.body) : undefined });
    return responder(url, options);
  };
  const client = createWixClient({ apiKey: API_KEY, siteId: SITE_ID, fetchImpl, logger });
  return { client, requests, logger };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('refuses to start without credentials', () => {
  assert.throws(() => createWixClient({ apiKey: '', siteId: SITE_ID }));
  assert.throws(() => createWixClient({ apiKey: API_KEY, siteId: '' }));
});

test('every request sends the API key and site ID headers', async () => {
  const { client, requests } = setup(() => json({ contact: wixContact() }));
  await client.getContact(CONTACT_ID);
  const headers = requests[0].options.headers;
  assert.equal(headers.Authorization, API_KEY);
  assert.equal(headers['wix-site-id'], SITE_ID);
});

test('queryContacts: first page sends only a limit', async () => {
  const { client, requests } = setup(() =>
    json({ contacts: [wixContact()], pagingMetadata: { count: 1, hasNext: true, cursors: { next: 'abc' } } })
  );
  const result = await client.queryContacts({ limit: 25 });
  assert.equal(requests[0].url, `${BASE}/query`);
  assert.equal(requests[0].options.method, 'POST');
  assert.deepEqual(requests[0].body, { query: { cursorPaging: { limit: 25 } } });
  assert.equal(result.contacts.length, 1);
  assert.equal(result.pagingMetadata.cursors.next, 'abc');
});

test('queryContacts: next page sends only the cursor (as Wix requires)', async () => {
  const { client, requests } = setup(() => json({ contacts: [], pagingMetadata: {} }));
  await client.queryContacts({ limit: 25, cursor: 'abc' });
  assert.deepEqual(requests[0].body, { query: { cursorPaging: { limit: 25, cursor: 'abc' } } });
});

test('queryContacts: copes with an empty answer', async () => {
  const { client } = setup(() => json({}));
  const result = await client.queryContacts();
  assert.deepEqual(result, { contacts: [], pagingMetadata: {} });
});

test('getContact: GET /contacts/{id} and returns the contact', async () => {
  const { client, requests } = setup(() => json({ contact: wixContact() }));
  const contact = await client.getContact(CONTACT_ID);
  assert.equal(requests[0].url, `${BASE}/${CONTACT_ID}`);
  assert.equal(requests[0].options.method, 'GET');
  assert.equal(requests[0].options.body, undefined);
  assert.equal(contact.id, CONTACT_ID);
});

test('createContact: POST with duplicate protection on', async () => {
  const { client, requests } = setup(() => json({ contact: wixContact() }));
  await client.createContact({ name: { first: 'John' } });
  assert.equal(requests[0].url, BASE);
  assert.equal(requests[0].options.method, 'POST');
  assert.deepEqual(requests[0].body, { contact: { name: { first: 'John' } }, allowDuplicates: false });
});

test('updateContact: PATCH with the revision as text', async () => {
  const { client, requests } = setup(() => json({ contact: wixContact({ revision: '4' }) }));
  const updated = await client.updateContact(CONTACT_ID, 3, { company: { name: 'New Co' } });
  assert.equal(requests[0].url, `${BASE}/${CONTACT_ID}`);
  assert.equal(requests[0].options.method, 'PATCH');
  assert.deepEqual(requests[0].body, { contact: { company: { name: 'New Co' }, revision: '3' }, allowDuplicates: false });
  assert.equal(updated.revision, '4');
});

test('updateContact: null values (used to remove email/phone) are sent as JSON null', async () => {
  const { client, requests } = setup(() => json({ contact: wixContact() }));
  await client.updateContact(CONTACT_ID, '3', { email: null, phone: null });
  assert.deepEqual(requests[0].body, { contact: { email: null, phone: null, revision: '3' }, allowDuplicates: false });
});

test('deleteContact: DELETE /contacts/{id}', async () => {
  const { client, requests } = setup(() => json({}));
  await client.deleteContact(CONTACT_ID);
  assert.equal(requests[0].url, `${BASE}/${CONTACT_ID}`);
  assert.equal(requests[0].options.method, 'DELETE');
});

test('Wix error responses become WixApiError with status and Wix code', async () => {
  const { client } = setup(() =>
    json(
      {
        message: 'A contact with the same identifier already exists',
        details: { applicationError: { code: 'DUPLICATE_CONTACT_EXISTS', description: '...' } },
      },
      409
    )
  );
  await assert.rejects(client.createContact({ email: { email: 'a@b.com' } }), (err) => {
    assert.ok(err instanceof WixApiError);
    assert.equal(err.status, 409);
    assert.equal(err.code, 'DUPLICATE_CONTACT_EXISTS');
    return true;
  });
});

test('a non-JSON error body is still handled', async () => {
  const { client } = setup(() => new Response('Bad Gateway', { status: 502 }));
  await assert.rejects(client.getContact(CONTACT_ID), (err) => err instanceof WixApiError && err.status === 502);
});

test('network failure becomes WIX_UNREACHABLE', async () => {
  const { client } = setup(() => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(client.getContact(CONTACT_ID), (err) => err.status === 0 && err.code === 'WIX_UNREACHABLE');
});

test('timeout becomes WIX_TIMEOUT', async () => {
  const { client } = setup(() => {
    const err = new Error('The operation timed out');
    err.name = 'TimeoutError';
    throw err;
  });
  await assert.rejects(client.getContact(CONTACT_ID), (err) => err.code === 'WIX_TIMEOUT');
});

test('logs never contain the API key', async () => {
  const { client, logger } = setup(() => json({ message: 'Unauthorized' }, 401));
  await assert.rejects(client.getContact(CONTACT_ID));
  assert.ok(logger.lines.length > 0);
  for (const line of logger.lines) assert.ok(!line.includes(API_KEY));
});
