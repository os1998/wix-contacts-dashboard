/**
 * validation.js: the rules for contact form input.
 *
 * This one file is used in two places:
 *   - by the server, which is the real gatekeeper (it can't be bypassed), and
 *   - by the browser, to show errors instantly before anything is sent.
 * Keeping the rules in one file means the two can never disagree.
 *
 * Length limits come from the Wix Contacts v5 docs (Create Contact):
 *   first/last name and company: max 1000 characters
 *   email: max 320 characters, phone: 1 to 50 characters
 * Wix also requires at least one of: first name, last name, email, phone.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(); // Node.js (server and tests)
  } else {
    root.ContactValidation = factory(); // Browser: window.ContactValidation
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FIELDS = ['firstName', 'lastName', 'email', 'phone', 'company'];

  var LABELS = {
    firstName: 'First name',
    lastName: 'Last name',
    email: 'Email',
    phone: 'Phone',
    company: 'Company',
  };

  var MAX_LENGTH = {
    firstName: 1000,
    lastName: 1000,
    email: 320,
    phone: 50,
    company: 1000,
  };

  // Deliberately simple: "something@something.something" with no spaces.
  var EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // Digits, spaces and the usual phone punctuation, optional leading +.
  var PHONE_ALLOWED = /^\+?[0-9\s().-]+$/;
  // Wix contact IDs are GUIDs, e.g. 085ccffa-6686-427f-a310-9b5e3058ebbc
  var GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  // Wix revisions are whole numbers sent as text, e.g. "3"
  var REVISION_PATTERN = /^\d+$/;

  /**
   * Checks contact input from the form.
   * Returns { errors, value }:
   *   errors: { fieldName: "message" }; empty object means valid.
   *           errors.form is used for problems that aren't about one field.
   *   value:  the cleaned-up input (spaces trimmed, missing fields = "").
   */
  function validateContactInput(input) {
    var errors = {};
    var value = {};

    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      return { errors: { form: 'Contact data is missing or not in the right format.' }, value: value };
    }

    FIELDS.forEach(function (field) {
      var raw = input[field];
      if (raw === undefined || raw === null) {
        value[field] = '';
        return;
      }
      if (typeof raw !== 'string') {
        value[field] = '';
        errors[field] = LABELS[field] + ' must be text.';
        return;
      }
      var trimmed = raw.trim();
      value[field] = trimmed;
      if (trimmed.length > MAX_LENGTH[field]) {
        errors[field] = LABELS[field] + ' must be at most ' + MAX_LENGTH[field] + ' characters.';
      }
    });

    if (!errors.email && value.email && !EMAIL_PATTERN.test(value.email)) {
      errors.email = 'Enter a valid email address, like name@example.com.';
    }

    if (!errors.phone && value.phone) {
      var digitCount = value.phone.replace(/\D/g, '').length;
      if (!PHONE_ALLOWED.test(value.phone)) {
        errors.phone = 'Phone can only contain digits, spaces and + - ( ) .';
      } else if (digitCount < 6 || digitCount > 15) {
        errors.phone = 'Phone must contain between 6 and 15 digits.';
      }
    }

    if (!value.firstName && !value.lastName && !value.email && !value.phone) {
      errors.form = 'Enter at least a first name, last name, email or phone.';
    }

    return { errors: errors, value: value };
  }

  function hasErrors(errors) {
    return Object.keys(errors).length > 0;
  }

  function isValidContactId(id) {
    return typeof id === 'string' && GUID_PATTERN.test(id);
  }

  function isValidRevision(revision) {
    if (typeof revision === 'number') {
      return Number.isInteger(revision) && revision >= 0;
    }
    return typeof revision === 'string' && REVISION_PATTERN.test(revision);
  }

  return {
    FIELDS: FIELDS,
    LABELS: LABELS,
    MAX_LENGTH: MAX_LENGTH,
    validateContactInput: validateContactInput,
    hasErrors: hasErrors,
    isValidContactId: isValidContactId,
    isValidRevision: isValidRevision,
  };
});
