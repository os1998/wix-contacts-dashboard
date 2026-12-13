/**
 * REAL integration test: talks to your actual Wix test site.
 *
 * It runs our real server code against the real Wix Contacts API, using the
 * credentials in .env. It creates ONE clearly labelled test contact, checks
 * every operation, and deletes it at the end (even if a step fails).
 *
 * Safety: it only runs when you confirm the site is a test site:
 *   RUN_INTEGRATION_TESTS=yes npm run test:integration
 *
 * Some tests are marked [DISCOVERY]: they check behavior the Wix docs don't
 * describe clearly, and print what Wix actually did (lines starting with #).
 */
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createWixClient, WixApiError } = require('../../server/wixClient');
const { createApp } = require('../../server/app');

const confirmed = process.env.RUN_INTEGRATION_TESTS === 'yes';
const hasCredentials = Boolean(process.env.WIX_API_KEY && process.env.WIX_SITE_ID);
const skip = !confirmed
  ? 'Set RUN_INTEGRATION_TESTS=yes to confirm WIX_SITE_ID is a TEST site.'
  : !hasCredentials
    ? 'WIX_API_KEY and WIX_SITE_ID must be set in .env.'
    : false;

const quietLogger = { info() {}, warn() {}, error: console.error };

// A unique, easy-to-spot test contact.
const runId = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
const TEST_CONTACT = {
  firstName: 'IntegrationTest',
  lastName: `ZZ-${runId}`,
  email: `wix-dashboard-it-${runId}@example.com`,
  phone: '+972 50 555 0101',
  company: 'Dashboard QA',
};

let wix; // direct Wix client: used to double-check what Wix really stored
let server;
let baseUrl;
const createdIds = new Set();
const shared = {}; // values passed from one step to the next

async function call(method, urlPath, body) {
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const res = await fetch(baseUrl + urlPath, options);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text };
}

/** Reads the contact straight from Wix (not through our API). */
async function readFromWix(id) {
  try {
    return await wix.getContact(id);
  } catch (err) {
    if (err instanceof WixApiError && err.status === 404) return null;
    throw err;
  }
}

before(async () => {
  if (skip) return;
  wix = createWixClient({ apiKey: process.env.WIX_API_KEY.trim(), siteId: process.env.WIX_SITE_ID.trim(), logger: quietLogger });
  const app = createApp({ wixClient: wix, logger: quietLogger });
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (skip) return;
  // Clean up: delete anything this run created that still exists.
  for (const id of createdIds) {
    try {
      if (await readFromWix(id)) {
        await wix.deleteContact(id);
        console.log(`# cleanup: deleted leftover test contact ${id}`);
      }
    } catch (err) {
      console.error(`# cleanup FAILED for ${id}: ${err.message}. Delete "${TEST_CONTACT.lastName}" manually in the Wix dashboard.`);
    }
  }
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('1. credentials work: list the first page of contacts', { skip }, async (t) => {
  const res = await call('GET', '/api/contacts?limit=5');
  assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${res.text}`);
  assert.ok(Array.isArray(res.json.contacts));
  t.diagnostic(`contacts on first page: ${res.json.contacts.length}; hasNext: ${res.json.paging.hasNext}`);
  t.diagnostic(`[DISCOVERY] total count returned by Wix query: ${res.json.paging.total === null ? 'NO' : res.json.paging.total}`);
});

test('2. create a contact', { skip }, async () => {
  const res = await call('POST', '/api/contacts', TEST_CONTACT);
  assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${res.text}`);
  const c = res.json.contact;
  createdIds.add(c.id);
  shared.id = c.id;
  shared.revision = c.revision;
  assert.match(c.id, /^[0-9a-f-]{36}$/);
  assert.ok(c.revision, 'Wix should return a revision');
});

test('3. the new contact is really stored in Wix (read back directly)', { skip }, async (t) => {
  assert.ok(shared.id, 'needs step 2');
  const c = await readFromWix(shared.id);
  assert.ok(c, 'contact should exist in Wix');
  assert.equal(c.name.first, TEST_CONTACT.firstName);
  assert.equal(c.name.last, TEST_CONTACT.lastName);
  assert.equal(c.email.email, TEST_CONTACT.email.toLowerCase());
  assert.equal(c.company.name, TEST_CONTACT.company);
  t.diagnostic(`stored phone: "${c.phone && c.phone.phone}" (e164: ${c.phone && c.phone.e164}); revision: ${c.revision}`);
});

test('4. the new contact shows on the first page of the list (newest first)', { skip }, async () => {
  assert.ok(shared.id, 'needs step 2');
  const res = await call('GET', '/api/contacts?limit=25');
  assert.equal(res.status, 200);
  assert.ok(
    res.json.contacts.some((c) => c.id === shared.id),
    'new contact should appear on the first page right after creating it'
  );
});

test('5. creating a duplicate (same email) is refused', { skip }, async () => {
  const res = await call('POST', '/api/contacts', { firstName: 'Duplicate', email: TEST_CONTACT.email.toUpperCase() });
  if (res.status === 201) createdIds.add(res.json.contact.id); // so cleanup removes it
  assert.equal(res.status, 409, `Expected 409, got ${res.status}: ${res.text}`);
  assert.equal(res.json.error.code, 'DUPLICATE_CONTACT');
});

test('6. update company and phone; revision goes up; Wix stores it', { skip }, async (t) => {
  assert.ok(shared.id, 'needs step 2');
  const res = await call('PATCH', `/api/contacts/${shared.id}`, {
    ...TEST_CONTACT,
    company: 'Dashboard QA (updated)',
    phone: '+972 50 555 0199',
    revision: shared.revision,
  });
  assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${res.text}`);
  assert.equal(res.json.unchanged, false);
  assert.ok(Number(res.json.contact.revision) > Number(shared.revision), 'revision should increase');
  t.diagnostic(`revision ${shared.revision} -> ${res.json.contact.revision}`);
  shared.oldRevision = shared.revision;
  shared.revision = res.json.contact.revision;

  const c = await readFromWix(shared.id);
  assert.equal(c.company.name, 'Dashboard QA (updated)');
  assert.equal(c.phone.phone, '+972 50 555 0199');
  assert.equal(c.name.first, TEST_CONTACT.firstName, 'unchanged fields stay the same');
});

test('7. an update with an old revision is refused by our API', { skip }, async () => {
  assert.ok(shared.oldRevision, 'needs step 6');
  const res = await call('PATCH', `/api/contacts/${shared.id}`, { ...TEST_CONTACT, company: 'Should not save', revision: shared.oldRevision });
  assert.equal(res.status, 409, `Expected 409, got ${res.status}: ${res.text}`);
  assert.equal(res.json.error.code, 'REVISION_CONFLICT');
  const c = await readFromWix(shared.id);
  assert.equal(c.company.name, 'Dashboard QA (updated)', 'nothing was overwritten');
});

test('8. Wix itself refuses an old revision with 409 INVALID_REVISION', { skip }, async (t) => {
  assert.ok(shared.oldRevision, 'needs step 6');
  let error = null;
  try {
    await wix.updateContact(shared.id, shared.oldRevision, { company: { name: 'Should not save' } });
  } catch (err) {
    error = err;
  }
  if (error) {
    t.diagnostic(`Wix answered HTTP ${error.status}, code: ${error.code || '(none)'}, message: ${String(error.message).slice(0, 200)}`);
  }
  assert.ok(error, 'Wix should reject an update with an old revision');
  // Observed on a real site on 2026-12-13; our errors.js relies on this code.
  assert.equal(error.status, 409);
  assert.equal(error.code, 'INVALID_REVISION');
  const c = await readFromWix(shared.id);
  assert.equal(c.company.name, 'Dashboard QA (updated)', 'nothing was overwritten');
});

test('9. clearing the company field removes it in Wix', { skip }, async (t) => {
  assert.ok(shared.id, 'needs step 2');
  const res = await call('PATCH', `/api/contacts/${shared.id}`, {
    ...TEST_CONTACT,
    company: '',
    phone: '+972 50 555 0199',
    revision: shared.revision,
  });
  t.diagnostic(`our API answered ${res.status}: ${res.text.slice(0, 300)}`);
  if (res.status === 200) shared.revision = res.json.contact.revision;
  const c = await readFromWix(shared.id);
  t.diagnostic(`Wix now stores company: ${JSON.stringify(c.company || null)}`);
  assert.equal(res.status, 200);
  assert.ok(!c.company || !c.company.name, 'company should be cleared in Wix');
});

test('9b. clearing phone and email removes them in Wix (the name stays)', { skip }, async (t) => {
  assert.ok(shared.id, 'needs step 2');
  const res = await call('PATCH', `/api/contacts/${shared.id}`, {
    firstName: TEST_CONTACT.firstName,
    lastName: TEST_CONTACT.lastName,
    email: '',
    phone: '',
    company: '',
    revision: shared.revision,
  });
  t.diagnostic(`our API answered ${res.status}: ${res.text.slice(0, 300)}`);
  if (res.status === 200) shared.revision = res.json.contact.revision;
  const c = await readFromWix(shared.id);
  t.diagnostic(`Wix now stores email: ${JSON.stringify(c.email || null)}, phone: ${JSON.stringify(c.phone || null)}`);
  assert.equal(res.status, 200);
  assert.ok(!c.email || !c.email.email, 'email should be cleared in Wix');
  assert.ok(!c.phone || !c.phone.phone, 'phone should be cleared in Wix');
  assert.equal(c.name.first, TEST_CONTACT.firstName, 'name stays');
});

test('10. paging: page 2 (via cursor) returns different contacts than page 1', { skip }, async (t) => {
  const page1 = await call('GET', '/api/contacts?limit=1');
  assert.equal(page1.status, 200);
  if (!page1.json.paging.hasNext) {
    t.skip('the site has only one contact, so there is no second page to test');
    return;
  }
  assert.ok(page1.json.paging.nextCursor, 'a next cursor should be provided');
  const page2 = await call('GET', `/api/contacts?limit=1&cursor=${encodeURIComponent(page1.json.paging.nextCursor)}`);
  assert.equal(page2.status, 200, `Expected 200, got ${page2.status}: ${page2.text}`);
  assert.equal(page2.json.contacts.length, 1);
  assert.notEqual(page2.json.contacts[0].id, page1.json.contacts[0].id);
});

test('11. delete the contact; it is gone from Wix and from the list', { skip }, async () => {
  assert.ok(shared.id, 'needs step 2');
  const res = await call('DELETE', `/api/contacts/${shared.id}`);
  assert.equal(res.status, 200, `Expected 200, got ${res.status}: ${res.text}`);
  assert.equal(await readFromWix(shared.id), null, 'Get should no longer find it');
  createdIds.delete(shared.id);

  const list = await call('GET', '/api/contacts?limit=100');
  assert.ok(!list.json.contacts.some((c) => c.id === shared.id), 'deleted contact should not be listed');
});

test('12. getting or deleting the deleted contact returns 404', { skip }, async (t) => {
  assert.ok(shared.id, 'needs step 2');
  const get = await call('GET', `/api/contacts/${shared.id}`);
  assert.equal(get.status, 404, `Expected 404, got ${get.status}: ${get.text}`);
  const del = await call('DELETE', `/api/contacts/${shared.id}`);
  t.diagnostic(`[DISCOVERY] deleting an already-deleted contact: our API answered ${del.status} (${del.json && del.json.error ? del.json.error.code : 'ok'})`);
  assert.ok([404, 200].includes(del.status));
});

test('13. a wrong API key is reported as WIX_AUTH_FAILED (key never echoed)', { skip }, async () => {
  const badKey = 'clearly-invalid-key-for-testing';
  const badClient = createWixClient({ apiKey: badKey, siteId: process.env.WIX_SITE_ID.trim(), logger: quietLogger });
  const badApp = createApp({ wixClient: badClient, logger: quietLogger });
  const badServer = await new Promise((resolve) => {
    const s = badApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const res = await fetch(`http://127.0.0.1:${badServer.address().port}/api/contacts`);
    const text = await res.text();
    assert.equal(res.status, 502, `Expected 502, got ${res.status}: ${text}`);
    assert.equal(JSON.parse(text).error.code, 'WIX_AUTH_FAILED');
    assert.ok(!text.includes(badKey));
  } finally {
    badServer.closeAllConnections();
    await new Promise((resolve) => badServer.close(resolve));
  }
});
