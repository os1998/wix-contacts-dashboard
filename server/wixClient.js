/**
 * wixClient.js: the ONLY file that talks to Wix.
 *
 * It adds the secret headers (API key + Site ID) to every request, sends it
 * to the Wix Contacts REST API (v5), and turns failed responses into a
 * WixApiError so the rest of the app can handle them in one place.
 *
 * Official docs:
 *   https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts-v5.md
 *   https://dev.wix.com/docs/go-headless/authentication/admin/make-rest-api-calls-with-an-api-key.md
 */

const DEFAULT_BASE_URL = 'https://www.wixapis.com/contacts/v5/contacts';
const DEFAULT_TIMEOUT_MS = 15000;

/** An error that came from Wix (or from not being able to reach Wix). */
class WixApiError extends Error {
  constructor({ status, body = null, code = null, message }) {
    super(message || `Wix API request failed with status ${status}`);
    this.name = 'WixApiError';
    // HTTP status returned by Wix. 0 means Wix never answered.
    this.status = status;
    // The parsed response body, if any.
    this.body = body;
    // Wix's machine-readable error code, e.g. "DUPLICATE_CONTACT_EXISTS".
    this.code = code || (body && body.details && body.details.applicationError && body.details.applicationError.code) || null;
  }
}

/**
 * Creates a small client object with one function per Wix operation.
 * `fetchImpl` can be replaced in tests with a fake, so tests never call Wix.
 */
function createWixClient({
  apiKey,
  siteId,
  fetchImpl = globalThis.fetch,
  baseUrl = DEFAULT_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  logger = console,
}) {
  if (!apiKey || !siteId) {
    throw new Error('createWixClient needs both apiKey and siteId.');
  }

  async function request(method, path, body) {
    const headers = {
      // API key auth: the key goes in Authorization, the target site in wix-site-id.
      Authorization: apiKey,
      'wix-site-id': siteId,
      Accept: 'application/json',
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let response;
    try {
      response = await fetchImpl(baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        // Give up if Wix doesn't answer in time, instead of hanging forever.
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
      logger.warn(`[wix] ${method} ${path || '/'} -> no response (${timedOut ? 'timeout' : 'network error'})`);
      throw new WixApiError({
        status: 0,
        code: timedOut ? 'WIX_TIMEOUT' : 'WIX_UNREACHABLE',
        message: timedOut ? 'Wix did not respond in time.' : 'Could not reach Wix.',
      });
    }

    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { message: text.slice(0, 500) };
      }
    }

    // Log only method, path and status. Never log headers: they hold the API key.
    const wixCode = data && data.details && data.details.applicationError && data.details.applicationError.code;
    logger.info(`[wix] ${method} ${path || '/'} -> ${response.status}${wixCode ? ` ${wixCode}` : ''}`);

    if (!response.ok) {
      throw new WixApiError({ status: response.status, body: data, message: data && data.message });
    }
    return data || {};
  }

  const contactPath = (id) => '/' + encodeURIComponent(id);

  return {
    /**
     * Query Contacts: POST /contacts/v5/contacts/query
     * Paging uses cursors (max 100 per page). For the next page Wix wants
     * ONLY the cursor, so we don't send filters or sorting with it.
     */
    async queryContacts({ limit = 25, cursor } = {}) {
      const cursorPaging = { limit };
      if (cursor) cursorPaging.cursor = cursor;
      const data = await request('POST', '/query', { query: { cursorPaging } });
      return { contacts: data.contacts || [], pagingMetadata: data.pagingMetadata || {} };
    },

    /** Get Contact: GET /contacts/v5/contacts/{id} */
    async getContact(id) {
      const data = await request('GET', contactPath(id));
      return data.contact;
    },

    /**
     * Create Contact: POST /contacts/v5/contacts
     * allowDuplicates: false keeps Wix's duplicate protection ON
     * (Wix answers 409 DUPLICATE_CONTACT_EXISTS for a repeated email/phone).
     */
    async createContact(contact) {
      const data = await request('POST', '', { contact, allowDuplicates: false });
      return data.contact;
    },

    /**
     * Update Contact: PATCH /contacts/v5/contacts/{id}
     * Only the fields in `changes` are sent. `revision` must be the contact's
     * current revision, otherwise Wix refuses the update.
     */
    async updateContact(id, revision, changes) {
      const data = await request('PATCH', contactPath(id), {
        contact: { ...changes, revision: String(revision) },
        allowDuplicates: false,
      });
      return data.contact;
    },

    /**
     * Delete Contact: DELETE /contacts/v5/contacts/{id}
     * Wix moves the contact to its trash bin (restorable for 90 days).
     */
    async deleteContact(id) {
      await request('DELETE', contactPath(id));
    },
  };
}

module.exports = { createWixClient, WixApiError, DEFAULT_BASE_URL };
