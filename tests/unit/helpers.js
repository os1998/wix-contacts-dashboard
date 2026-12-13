/**
 * helpers.js: shared tools for the automated tests.
 * Nothing here talks to the real Wix: every Wix response is fake.
 */
const CONTACT_ID = '085ccffa-6686-427f-a310-9b5e3058ebbc';

/** A logger that stores messages instead of printing them. */
function makeLogger() {
  const lines = [];
  const record = (...args) => lines.push(args.map(String).join(' '));
  return { lines, info: record, warn: record, error: record };
}

/** A contact as Wix v5 returns it (shape from the Get Contact docs). */
function wixContact(overrides = {}) {
  return {
    id: CONTACT_ID,
    revision: '3',
    name: { first: 'John', last: 'Doe' },
    email: { email: 'john.doe@example.com', subscriptionStatus: { status: 'NOT_SET' } },
    phone: { tag: 'MOBILE', phone: '+1-555-0101' },
    company: { name: 'Acme Corp', jobTitle: 'Engineer' },
    createdDate: '2026-07-01T18:31:58.331Z',
    updatedDate: '2026-07-01T18:31:58.331Z',
    ...overrides,
  };
}

/**
 * A fake Wix client. Pass the functions a test expects to be called;
 * any other call throws, so unexpected Wix calls make the test fail.
 */
function makeFakeWixClient(handlers = {}) {
  const calls = [];
  const client = { calls };
  for (const name of ['queryContacts', 'getContact', 'createContact', 'updateContact', 'deleteContact']) {
    client[name] = async (...args) => {
      calls.push({ name, args });
      if (!handlers[name]) throw new Error(`Unexpected call to ${name}`);
      return handlers[name](...args);
    };
  }
  client.callsTo = (name) => calls.filter((c) => c.name === name);
  return client;
}

/** Starts the real Express app on a random free port. */
async function startServer(wixClient, logger = makeLogger()) {
  // Loaded here (not at the top) so tests that don't need a server can run on their own.
  const { createApp } = require('../../server/app');
  const app = createApp({ wixClient, logger });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, body, rawBody) {
    const options = { method, headers: {} };
    if (rawBody !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = rawBody;
    } else if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    const res = await fetch(baseUrl + path, options);
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, json, text, headers: res.headers };
  }

  async function close() {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }

  return { baseUrl, call, close, logger };
}

module.exports = { CONTACT_ID, makeLogger, wixContact, makeFakeWixClient, startServer };
