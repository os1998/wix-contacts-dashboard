/**
 * Tests for the API routes in server/app.js.
 * The real Express app runs on a random port; Wix is replaced by a fake
 * client, so these tests check OUR behavior, not the real Wix service.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WixApiError, createWixClient } = require('../../server/wixClient');
const { CONTACT_ID, makeLogger, wixContact, makeFakeWixClient, startServer } = require('./helpers');

function wixError(status, code, message = 'Wix error') {
  return new WixApiError({ status, body: { message, details: code ? { applicationError: { code } } : undefined }, message });
}

/** Runs `fn` with a started server, and always stops the server afterwards. */
async function withServer(wixClient, fn) {
  const server = await startServer(wixClient);
  try {
    await fn(server);
  } finally {
    await server.close();
  }
}

// ---------------- List ----------------

test('GET /api/contacts returns simplified contacts and paging info', async () => {
  const wix = makeFakeWixClient({
    queryContacts: async () => ({
      contacts: [wixContact(), wixContact({ id: '11111111-1111-1111-1111-111111111111', name: { first: 'Ann' }, company: undefined })],
      pagingMetadata: { count: 2, hasNext: true, cursors: { next: 'cursor-2' }, total: 30 },
    }),
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('GET', '/api/contacts');
    assert.equal(res.status, 200);
    assert.deepEqual(wix.callsTo('queryContacts')[0].args[0], { limit: 25, cursor: undefined });
    assert.deepEqual(res.json.contacts[0], {
      id: CONTACT_ID,
      revision: '3',
      firstName: 'John',
      lastName: 'Doe',
      email: 'john.doe@example.com',
      phone: '+1-555-0101',
      company: 'Acme Corp',
      isMember: false,
      createdDate: '2026-07-01T18:31:58.331Z',
      updatedDate: '2026-07-01T18:31:58.331Z',
    });
    assert.equal(res.json.contacts[1].lastName, '');
    assert.equal(res.json.contacts[1].company, '');
    assert.deepEqual(res.json.paging, { limit: 25, hasNext: true, nextCursor: 'cursor-2', total: 30 });
  });
});

test('GET /api/contacts passes limit and cursor for the next page', async () => {
  const wix = makeFakeWixClient({ queryContacts: async () => ({ contacts: [], pagingMetadata: {} }) });
  await withServer(wix, async ({ call }) => {
    const res = await call('GET', '/api/contacts?limit=10&cursor=cursor-2');
    assert.equal(res.status, 200);
    assert.deepEqual(wix.callsTo('queryContacts')[0].args[0], { limit: 10, cursor: 'cursor-2' });
    assert.deepEqual(res.json, { contacts: [], paging: { limit: 10, hasNext: false, nextCursor: null, total: null } });
  });
});

test('GET /api/contacts rejects a bad limit without calling Wix', async () => {
  const wix = makeFakeWixClient();
  await withServer(wix, async ({ call }) => {
    for (const limit of ['0', '101', 'abc', '2.5']) {
      const res = await call('GET', `/api/contacts?limit=${limit}`);
      assert.equal(res.status, 400, `limit=${limit}`);
      assert.equal(res.json.error.code, 'INVALID_LIMIT');
    }
    assert.equal(wix.calls.length, 0);
  });
});

test('a member contact is flagged with isMember', async () => {
  const wix = makeFakeWixClient({
    queryContacts: async () => ({ contacts: [wixContact({ memberInfo: { memberId: 'm-1' } })], pagingMetadata: {} }),
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('GET', '/api/contacts');
    assert.equal(res.json.contacts[0].isMember, true);
  });
});

// ---------------- Get ----------------

test('GET /api/contacts/:id returns one contact', async () => {
  const wix = makeFakeWixClient({ getContact: async () => wixContact() });
  await withServer(wix, async ({ call }) => {
    const res = await call('GET', `/api/contacts/${CONTACT_ID}`);
    assert.equal(res.status, 200);
    assert.equal(res.json.contact.firstName, 'John');
    assert.equal(wix.callsTo('getContact')[0].args[0], CONTACT_ID);
  });
});

test('GET /api/contacts/:id rejects an invalid ID without calling Wix', async () => {
  const wix = makeFakeWixClient();
  await withServer(wix, async ({ call }) => {
    const res = await call('GET', '/api/contacts/not-a-real-id');
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, 'INVALID_CONTACT_ID');
    assert.equal(wix.calls.length, 0);
  });
});

test('GET /api/contacts/:id returns 404 when Wix has no such contact', async () => {
  const wix = makeFakeWixClient({
    getContact: async () => {
      throw wixError(404, null, 'Contact not found');
    },
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('GET', `/api/contacts/${CONTACT_ID}`);
    assert.equal(res.status, 404);
    assert.equal(res.json.error.code, 'NOT_FOUND');
  });
});

// ---------------- Create ----------------

test('POST /api/contacts creates a contact with the Wix shape', async () => {
  const wix = makeFakeWixClient({ createContact: async () => wixContact({ revision: '1' }) });
  await withServer(wix, async ({ call }) => {
    const res = await call('POST', '/api/contacts', {
      firstName: ' John ',
      lastName: 'Doe',
      email: 'john.doe@example.com',
      phone: '+1-555-0101',
      company: 'Acme Corp',
    });
    assert.equal(res.status, 201);
    assert.deepEqual(wix.callsTo('createContact')[0].args[0], {
      name: { first: 'John', last: 'Doe' },
      email: { email: 'john.doe@example.com' },
      phone: { phone: '+1-555-0101' },
      company: { name: 'Acme Corp' },
    });
    assert.equal(res.json.contact.id, CONTACT_ID);
  });
});

test('POST /api/contacts leaves out empty fields', async () => {
  const wix = makeFakeWixClient({ createContact: async () => wixContact() });
  await withServer(wix, async ({ call }) => {
    await call('POST', '/api/contacts', { firstName: '', lastName: '', email: 'only@example.com', phone: '', company: '' });
    assert.deepEqual(wix.callsTo('createContact')[0].args[0], { email: { email: 'only@example.com' } });
  });
});

test('POST /api/contacts returns field errors and does not call Wix', async () => {
  const wix = makeFakeWixClient();
  await withServer(wix, async ({ call }) => {
    const res = await call('POST', '/api/contacts', { firstName: 'Ann', email: 'not-an-email', phone: 'abc' });
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    assert.ok(res.json.error.fieldErrors.email);
    assert.ok(res.json.error.fieldErrors.phone);
    assert.equal(wix.calls.length, 0);
  });
});

test('POST /api/contacts rejects an empty contact', async () => {
  const wix = makeFakeWixClient();
  await withServer(wix, async ({ call }) => {
    const res = await call('POST', '/api/contacts', {});
    assert.equal(res.status, 400);
    assert.ok(res.json.error.fieldErrors.form);
  });
});

test('POST /api/contacts reports duplicates clearly (Wix 409 DUPLICATE_CONTACT_EXISTS)', async () => {
  const wix = makeFakeWixClient({
    createContact: async () => {
      throw wixError(409, 'DUPLICATE_CONTACT_EXISTS');
    },
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('POST', '/api/contacts', { email: 'john.doe@example.com' });
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'DUPLICATE_CONTACT');
    assert.match(res.json.error.message, /already exists/);
  });
});

test('POST /api/contacts with broken JSON returns 400', async () => {
  const wix = makeFakeWixClient();
  await withServer(wix, async ({ call }) => {
    const res = await call('POST', '/api/contacts', undefined, '{"firstName": ');
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, 'INVALID_JSON');
  });
});

// ---------------- Update ----------------

test('PATCH sends only changed fields, with the current revision', async () => {
  const wix = makeFakeWixClient({
    getContact: async () => wixContact(),
    updateContact: async () => wixContact({ revision: '4', company: { name: 'New Co', jobTitle: 'Engineer' } }),
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, {
      revision: '3',
      firstName: 'John',
      lastName: 'Doe',
      email: 'john.doe@example.com',
      phone: '+1-555-0101',
      company: 'New Co',
    });
    assert.equal(res.status, 200);
    const [id, revision, changes] = wix.callsTo('updateContact')[0].args;
    assert.equal(id, CONTACT_ID);
    assert.equal(revision, '3');
    // Only company changed; the hidden job title is kept.
    assert.deepEqual(changes, { company: { name: 'New Co', jobTitle: 'Engineer' } });
    assert.equal(res.json.contact.revision, '4');
    assert.equal(res.json.unchanged, false);
  });
});

test('PATCH keeps the phone type when the phone changes', async () => {
  const wix = makeFakeWixClient({ getContact: async () => wixContact(), updateContact: async () => wixContact() });
  await withServer(wix, async ({ call }) => {
    await call('PATCH', `/api/contacts/${CONTACT_ID}`, {
      revision: '3',
      firstName: 'John',
      lastName: 'Doe',
      email: 'john.doe@example.com',
      phone: '+1-555-0199',
      company: 'Acme Corp',
    });
    assert.deepEqual(wix.callsTo('updateContact')[0].args[2], { phone: { phone: '+1-555-0199', tag: 'MOBILE' } });
  });
});

test('PATCH: clearing email and phone sends null (the only form Wix accepts)', async () => {
  const wix = makeFakeWixClient({ getContact: async () => wixContact(), updateContact: async () => wixContact() });
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, {
      revision: '3',
      firstName: 'John',
      lastName: 'Doe',
      email: '',
      phone: '',
      company: 'Acme Corp',
    });
    assert.equal(res.status, 200);
    assert.deepEqual(wix.callsTo('updateContact')[0].args[2], { email: null, phone: null });
  });
});

test('PATCH: clearing company sends an empty name and keeps the job title', async () => {
  const wix = makeFakeWixClient({ getContact: async () => wixContact(), updateContact: async () => wixContact() });
  await withServer(wix, async ({ call }) => {
    await call('PATCH', `/api/contacts/${CONTACT_ID}`, {
      revision: '3',
      firstName: 'John',
      lastName: 'Doe',
      email: 'john.doe@example.com',
      phone: '+1-555-0101',
      company: '',
    });
    assert.deepEqual(wix.callsTo('updateContact')[0].args[2], { company: { name: '', jobTitle: 'Engineer' } });
  });
});

test('PATCH: clearing every identifying field is refused before calling Wix', async () => {
  const wix = makeFakeWixClient();
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, { revision: '3', firstName: '', lastName: '', email: '', phone: '', company: 'Acme' });
    assert.equal(res.status, 400);
    assert.ok(res.json.error.fieldErrors.form);
    assert.equal(wix.calls.length, 0);
  });
});

test('PATCH with no changes does not call Wix update', async () => {
  const wix = makeFakeWixClient({ getContact: async () => wixContact() });
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, {
      revision: '3',
      firstName: 'John',
      lastName: 'Doe',
      email: 'JOHN.DOE@example.com', // only letter case differs
      phone: '+1-555-0101',
      company: 'Acme Corp',
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.unchanged, true);
    assert.equal(wix.callsTo('updateContact').length, 0);
  });
});

test('PATCH with an old revision returns REVISION_CONFLICT and does not overwrite', async () => {
  const wix = makeFakeWixClient({ getContact: async () => wixContact({ revision: '5' }) });
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, { revision: '3', firstName: 'Changed' });
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'REVISION_CONFLICT');
    assert.equal(wix.callsTo('updateContact').length, 0);
  });
});

test('PATCH rejected by Wix with INVALID_REVISION (observed on a real site) is reported as a conflict', async () => {
  const wix = makeFakeWixClient({
    getContact: async () => wixContact(),
    updateContact: async () => {
      throw wixError(409, 'INVALID_REVISION', 'Outdated revision for entity id');
    },
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, { revision: '3', firstName: 'Changed' });
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'REVISION_CONFLICT');
    assert.equal(res.json.error.details.wixCode, 'INVALID_REVISION');
  });
});

test('any other Wix 409 is also reported as a conflict (safety net)', async () => {
  const wix = makeFakeWixClient({
    getContact: async () => wixContact(),
    updateContact: async () => {
      throw wixError(409, null, 'conflict');
    },
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, { revision: '3', firstName: 'Changed' });
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'REVISION_CONFLICT');
  });
});

test('PATCH without a revision is rejected before calling Wix', async () => {
  const wix = makeFakeWixClient();
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, { firstName: 'John' });
    assert.equal(res.status, 400);
    assert.ok(res.json.error.fieldErrors.revision);
    assert.equal(wix.calls.length, 0);
  });
});

test('PATCH validates fields the same way as create', async () => {
  const wix = makeFakeWixClient();
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, { revision: '3', email: 'bad@' });
    assert.equal(res.status, 400);
    assert.ok(res.json.error.fieldErrors.email);
    assert.equal(wix.calls.length, 0);
  });
});

test('PATCH: duplicate email on update is reported', async () => {
  const wix = makeFakeWixClient({
    getContact: async () => wixContact(),
    updateContact: async () => {
      throw wixError(409, 'DUPLICATE_CONTACT_EXISTS');
    },
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, { revision: '3', email: 'taken@example.com', firstName: 'John' });
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'DUPLICATE_CONTACT');
  });
});

test("PATCH: a member's email can't be changed (Wix 428)", async () => {
  const wix = makeFakeWixClient({
    getContact: async () => wixContact(),
    updateContact: async () => {
      throw wixError(428, 'CANNOT_UPDATE_MEMBER_EMAIL');
    },
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('PATCH', `/api/contacts/${CONTACT_ID}`, { revision: '3', email: 'new@example.com', firstName: 'John' });
    assert.equal(res.status, 422);
    assert.equal(res.json.error.code, 'MEMBER_EMAIL_LOCKED');
  });
});

// ---------------- Delete ----------------

test('DELETE /api/contacts/:id deletes the contact', async () => {
  const wix = makeFakeWixClient({ deleteContact: async () => undefined });
  await withServer(wix, async ({ call }) => {
    const res = await call('DELETE', `/api/contacts/${CONTACT_ID}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { deleted: true, id: CONTACT_ID });
    assert.equal(wix.callsTo('deleteContact')[0].args[0], CONTACT_ID);
  });
});

test('DELETE rejects an invalid ID without calling Wix', async () => {
  const wix = makeFakeWixClient();
  await withServer(wix, async ({ call }) => {
    const res = await call('DELETE', '/api/contacts/123');
    assert.equal(res.status, 400);
    assert.equal(wix.calls.length, 0);
  });
});

test('DELETE explains Wix delete restrictions', async () => {
  const cases = [
    ['CANNOT_DELETE_MEMBER', 428, 'CANNOT_DELETE_MEMBER'],
    ['UNAUTHORIZED_DELETE_MEMBER', 403, 'CANNOT_DELETE_MEMBER'],
    ['CANNOT_DELETE_WIX_USERS_MEMBER', 428, 'CANNOT_DELETE_OWNER'],
    ['CANNOT_DELETE_CONTACT_WITH_BILLING_SUBSCRIPTION', 428, 'CANNOT_DELETE_SUBSCRIBER'],
  ];
  for (const [wixCode, wixStatus, ourCode] of cases) {
    const wix = makeFakeWixClient({
      deleteContact: async () => {
        throw wixError(wixStatus, wixCode);
      },
    });
    await withServer(wix, async ({ call }) => {
      const res = await call('DELETE', `/api/contacts/${CONTACT_ID}`);
      assert.equal(res.status, 422, wixCode);
      assert.equal(res.json.error.code, ourCode);
    });
  }
});

test('DELETE of an already-deleted contact returns 404', async () => {
  const wix = makeFakeWixClient({
    deleteContact: async () => {
      throw wixError(404, null);
    },
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('DELETE', `/api/contacts/${CONTACT_ID}`);
    assert.equal(res.status, 404);
  });
});

// ---------------- General errors ----------------

test('Wix being down or slow gives a clear message', async () => {
  const cases = [
    [new WixApiError({ status: 0, code: 'WIX_UNREACHABLE' }), 503, 'WIX_UNREACHABLE'],
    [new WixApiError({ status: 0, code: 'WIX_TIMEOUT' }), 504, 'WIX_TIMEOUT'],
    [wixError(500, null), 502, 'WIX_ERROR'],
    [wixError(429, null), 503, 'WIX_RATE_LIMITED'],
  ];
  for (const [error, status, code] of cases) {
    const wix = makeFakeWixClient({
      queryContacts: async () => {
        throw error;
      },
    });
    await withServer(wix, async ({ call }) => {
      const res = await call('GET', '/api/contacts');
      assert.equal(res.status, status, code);
      assert.equal(res.json.error.code, code);
    });
  }
});

test('a Wix 400 is passed on with the Wix reason', async () => {
  const wix = makeFakeWixClient({
    createContact: async () => {
      throw wixError(400, null, 'phone is invalid');
    },
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('POST', '/api/contacts', { phone: '+1 555 0101 99' });
    assert.equal(res.status, 400);
    assert.equal(res.json.error.code, 'WIX_REJECTED_INPUT');
    assert.match(res.json.error.message, /phone is invalid/);
  });
});

test('an unexpected bug returns a generic 500 without internal details', async () => {
  const wix = makeFakeWixClient({
    queryContacts: async () => {
      throw new Error('secret internal detail');
    },
  });
  await withServer(wix, async ({ call }) => {
    const res = await call('GET', '/api/contacts');
    assert.equal(res.status, 500);
    assert.equal(res.json.error.code, 'INTERNAL_ERROR');
    assert.ok(!res.text.includes('secret internal detail'));
  });
});

test('unknown API routes return JSON 404', async () => {
  await withServer(makeFakeWixClient(), async ({ call }) => {
    const res = await call('GET', '/api/nope');
    assert.equal(res.status, 404);
    assert.equal(res.json.error.code, 'NOT_FOUND');
  });
});

test('the shared validation script is served to the browser', async () => {
  await withServer(makeFakeWixClient(), async ({ call }) => {
    const res = await call('GET', '/validation.js');
    assert.equal(res.status, 200);
    assert.match(res.text, /ContactValidation/);
  });
});

// ---------------- Secrets ----------------

test('the API key never reaches the browser or the logs, even when Wix rejects it', async () => {
  const API_KEY = 'super-secret-test-key-123';
  const SITE_ID = 'secret-site-id-456';
  // Real wixClient, fake network: Wix answers 401 Unauthorized.
  const fetchImpl = async () => new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 });
  const logger = makeLogger();
  const wixClient = createWixClient({ apiKey: API_KEY, siteId: SITE_ID, fetchImpl, logger });
  const server = await startServer(wixClient, logger);
  try {
    const responses = [
      await server.call('GET', '/api/contacts'),
      await server.call('GET', `/api/contacts/${CONTACT_ID}`),
      await server.call('POST', '/api/contacts', { firstName: 'Ann' }),
      await server.call('DELETE', `/api/contacts/${CONTACT_ID}`),
    ];
    for (const res of responses) {
      assert.equal(res.status, 502);
      assert.equal(res.json.error.code, 'WIX_AUTH_FAILED');
      assert.ok(!res.text.includes(API_KEY), 'API key leaked in response');
      assert.ok(!res.text.includes(SITE_ID), 'Site ID leaked in response');
    }
    for (const line of logger.lines) {
      assert.ok(!line.includes(API_KEY), 'API key leaked in logs');
    }
  } finally {
    await server.close();
  }
});

test('responses include basic security headers', async () => {
  await withServer(makeFakeWixClient(), async ({ call }) => {
    const res = await call('GET', '/api/health');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-powered-by'), null);
  });
});
