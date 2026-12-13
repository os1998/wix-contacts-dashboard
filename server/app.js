/**
 * app.js: our own small API that the browser calls.
 *
 *   GET    /api/contacts           list contacts (one page at a time)
 *   GET    /api/contacts/:id       get one contact (used before editing)
 *   POST   /api/contacts           create a contact
 *   PATCH  /api/contacts/:id       update a contact (needs its revision)
 *   DELETE /api/contacts/:id       delete a contact (goes to Wix trash bin)
 *
 * Each route: check the input -> call Wix through wixClient -> reply with
 * simple JSON. Any error is turned into a clear message by errors.js.
 *
 * The Wix client is passed in ("dependency injection"), so automated tests
 * can pass a fake one and never touch a real Wix site.
 */
const path = require('node:path');
const express = require('express');
const { validateContactInput, hasErrors, isValidContactId, isValidRevision } = require('./validation');
const { fromWix, toWixCreate, buildUpdatePatch } = require('./contactMapper');
const { AppError, toHttpError } = require('./errors');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100; // Wix's maximum for cursor paging
const MAX_CURSOR_LENGTH = 2000;

function parsePageSize(raw) {
  if (raw === undefined) return DEFAULT_PAGE_SIZE;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE_SIZE) {
    throw new AppError(400, 'INVALID_LIMIT', `limit must be a whole number from 1 to ${MAX_PAGE_SIZE}.`);
  }
  return n;
}

function requireValidId(id) {
  if (!isValidContactId(id)) {
    throw new AppError(400, 'INVALID_CONTACT_ID', 'The contact ID is not valid.');
  }
  return id;
}

function validationError(errors) {
  return new AppError(400, 'VALIDATION_ERROR', 'Please fix the highlighted fields.', { fieldErrors: errors });
}

function createApp({ wixClient, logger = console }) {
  if (!wixClient) throw new Error('createApp needs a wixClient.');

  const app = express();
  app.disable('x-powered-by');

  // Basic security headers for the browser.
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });

  // Read JSON request bodies (small limit: a contact is tiny).
  app.use(express.json({ limit: '10kb' }));

  app.get('/api/health', (req, res) => {
    res.json({ ok: true });
  });

  // ---- List contacts (Query Contacts) ----
  app.get('/api/contacts', async (req, res) => {
    const limit = parsePageSize(req.query.limit);
    const cursor = typeof req.query.cursor === 'string' && req.query.cursor ? req.query.cursor : undefined;
    if (cursor && cursor.length > MAX_CURSOR_LENGTH) {
      throw new AppError(400, 'INVALID_CURSOR', 'The page cursor is not valid.');
    }

    const { contacts, pagingMetadata } = await wixClient.queryContacts({ limit, cursor });
    res.json({
      contacts: contacts.map(fromWix),
      paging: {
        limit,
        hasNext: Boolean(pagingMetadata.hasNext),
        nextCursor: (pagingMetadata.cursors && pagingMetadata.cursors.next) || null,
        total: typeof pagingMetadata.total === 'number' ? pagingMetadata.total : null,
      },
    });
  });

  // ---- Get one contact (Get Contact) ----
  app.get('/api/contacts/:id', async (req, res) => {
    const id = requireValidId(req.params.id);
    const contact = await wixClient.getContact(id);
    res.json({ contact: fromWix(contact) });
  });

  // ---- Create a contact (Create Contact) ----
  app.post('/api/contacts', async (req, res) => {
    const { errors, value } = validateContactInput(req.body);
    if (hasErrors(errors)) throw validationError(errors);

    const created = await wixClient.createContact(toWixCreate(value));
    res.status(201).json({ contact: fromWix(created) });
  });

  // ---- Update a contact (Get Contact + Update Contact) ----
  app.patch('/api/contacts/:id', async (req, res) => {
    const id = requireValidId(req.params.id);
    const body = req.body || {};
    const { errors, value } = validateContactInput(body);
    if (!isValidRevision(body.revision)) {
      errors.revision = 'Missing or invalid revision. Reload the contact and try again.';
    }
    if (hasErrors(errors)) throw validationError(errors);

    // 1. Read the latest copy from Wix (Wix is the source of truth).
    const current = await wixClient.getContact(id);

    // 2. If the revision the user edited is not the latest one, someone else
    //    changed the contact in the meantime. Stop instead of overwriting.
    if (String(current.revision) !== String(body.revision)) {
      throw new AppError(
        409,
        'REVISION_CONFLICT',
        'This contact was changed somewhere else after you opened it. Reload it to see the latest version, then try again.'
      );
    }

    // 3. Send only what changed. Wix checks the revision again on its side,
    //    which also covers a change happening between steps 1 and 3.
    const changes = buildUpdatePatch(current, value);
    if (Object.keys(changes).length === 0) {
      return res.json({ contact: fromWix(current), unchanged: true });
    }
    const updated = await wixClient.updateContact(id, current.revision, changes);
    res.json({ contact: fromWix(updated), unchanged: false });
  });

  // ---- Delete a contact (Delete Contact) ----
  app.delete('/api/contacts/:id', async (req, res) => {
    const id = requireValidId(req.params.id);
    await wixClient.deleteContact(id);
    res.json({ deleted: true, id });
  });

  // Unknown /api/... routes
  app.use('/api', (req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown API route.' } });
  });

  // The browser reuses the exact same validation rules as the server.
  app.get('/validation.js', (req, res) => {
    res.sendFile(path.join(__dirname, 'validation.js'));
  });

  // The dashboard itself (HTML, CSS, JS) from the public/ folder.
  app.use(express.static(PUBLIC_DIR));

  // Central error handler: every error ends up here.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const { status, body } = toHttpError(err);
    if (status >= 500) {
      logger.error(`[api] ${req.method} ${req.originalUrl} -> ${status} ${body.error.code}`);
      if (!(err instanceof AppError) && !(err && err.name === 'WixApiError')) {
        logger.error(err); // unexpected bug: print it so it can be fixed
      }
    }
    res.status(status).json(body);
  });

  return app;
}

module.exports = { createApp };
