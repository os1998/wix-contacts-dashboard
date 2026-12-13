/**
 * errors.js: turns any error into a clear, safe JSON response for the browser.
 *
 * Every error response from our API has the same shape:
 *   { "error": { "code": "SOME_CODE", "message": "Plain-language message", ... } }
 * The browser shows `message`; tests and QA can rely on `code`.
 *
 * Wix error codes below come from the "Possible Errors" lists in the
 * Contacts v5 docs for Create, Update and Delete Contact.
 */
const { WixApiError } = require('./wixClient');

/** An error our own server raises on purpose (validation, conflicts, ...). */
class AppError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const MEMBER_DELETE_MESSAGE =
  "This contact is a site member, so it can't be deleted here. Remove the member in the Wix dashboard first.";

// Known Wix error codes -> [our HTTP status, our code, message for the user]
const WIX_CODE_MAP = {
  DUPLICATE_CONTACT_EXISTS: [409, 'DUPLICATE_CONTACT', 'A contact with this email or phone number already exists in Wix.'],
  // Not listed in the docs; observed on a real site (HTTP 409, "Outdated revision for entity id").
  INVALID_REVISION: [
    409,
    'REVISION_CONFLICT',
    'This contact was changed somewhere else after you opened it. Reload it to see the latest version, then try again.',
  ],
  CANNOT_UPDATE_MEMBER_EMAIL: [
    422,
    'MEMBER_EMAIL_LOCKED',
    "This contact is a site member, so their email can't be changed here. Change it in the Wix dashboard under Site Members.",
  ],
  CANNOT_DELETE_MEMBER: [422, 'CANNOT_DELETE_MEMBER', MEMBER_DELETE_MESSAGE],
  UNAUTHORIZED_DELETE_MEMBER: [422, 'CANNOT_DELETE_MEMBER', MEMBER_DELETE_MESSAGE],
  CANNOT_DELETE_WIX_USERS_MEMBER: [422, 'CANNOT_DELETE_OWNER', "This contact is the site owner or a contributor and can't be deleted."],
  CANNOT_DELETE_CONTACT_WITH_BILLING_SUBSCRIPTION: [
    422,
    'CANNOT_DELETE_SUBSCRIBER',
    "This contact has an active billing subscription and can't be deleted.",
  ],
  INSUFFICIENT_CONTACT_DATA: [400, 'VALIDATION_ERROR', 'A contact needs at least a name, email or phone.'],
};

function errorBody(code, message, extra = {}) {
  return { error: { code, message, ...extra } };
}

function fromWixError(err) {
  // Extra details that help QA/debugging. Never includes credentials.
  const details = { wixStatus: err.status, wixCode: err.code };

  const mapped = err.code && WIX_CODE_MAP[err.code];
  if (mapped) {
    const [status, code, message] = mapped;
    return { status, body: errorBody(code, message, { details }) };
  }
  if (err.code === 'WIX_TIMEOUT') {
    return { status: 504, body: errorBody('WIX_TIMEOUT', 'Wix took too long to respond. Please try again.', { details }) };
  }
  if (err.code === 'WIX_UNREACHABLE') {
    return {
      status: 503,
      body: errorBody('WIX_UNREACHABLE', 'Could not connect to Wix. Check your internet connection and try again.', { details }),
    };
  }

  switch (err.status) {
    case 401:
    case 403:
      return {
        status: 502,
        body: errorBody(
          'WIX_AUTH_FAILED',
          'Wix rejected the credentials. Check WIX_API_KEY and WIX_SITE_ID in .env, and that the API key has the Contacts permissions for this site.',
          { details }
        ),
      };
    case 404:
      return { status: 404, body: errorBody('NOT_FOUND', 'This contact no longer exists in Wix. It may have been deleted.', { details }) };
    case 409:
      // Any other 409 is treated as a conflict too (safety net; the known
      // revision code INVALID_REVISION is handled in WIX_CODE_MAP above).
      return {
        status: 409,
        body: errorBody(
          'REVISION_CONFLICT',
          'This contact was changed somewhere else after you opened it. Reload it to see the latest version, then try again.',
          { details }
        ),
      };
    case 429:
      return { status: 503, body: errorBody('WIX_RATE_LIMITED', 'Wix is receiving too many requests. Wait a moment and try again.', { details }) };
    case 400: {
      const wixMessage = (err.message || '').slice(0, 300);
      return { status: 400, body: errorBody('WIX_REJECTED_INPUT', `Wix rejected the data: ${wixMessage}`, { details }) };
    }
    default:
      return { status: 502, body: errorBody('WIX_ERROR', 'Wix had a problem handling the request. Please try again later.', { details }) };
  }
}

/** Converts any thrown error into { status, body }. */
function toHttpError(err) {
  if (err instanceof AppError) {
    return { status: err.status, body: errorBody(err.code, err.message, err.extra) };
  }
  if (err instanceof WixApiError) {
    return fromWixError(err);
  }
  // Errors raised by express.json() when the request body is broken or huge.
  if (err && err.type === 'entity.parse.failed') {
    return { status: 400, body: errorBody('INVALID_JSON', 'The request body is not valid JSON.') };
  }
  if (err && err.type === 'entity.too.large') {
    return { status: 413, body: errorBody('PAYLOAD_TOO_LARGE', 'The request is too large.') };
  }
  return { status: 500, body: errorBody('INTERNAL_ERROR', 'Something went wrong on the server.') };
}

module.exports = { AppError, toHttpError };
