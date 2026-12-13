/**
 * contactMapper.js: translates between two shapes of a contact.
 *
 * Wix stores a contact as nested objects:
 *   { id, revision, name: { first, last }, email: { email }, phone: { phone, tag },
 *     company: { name, jobTitle }, ... }
 * The dashboard uses a simple flat shape:
 *   { id, revision, firstName, lastName, email, phone, company, ... }
 */

/** Wix contact -> dashboard contact. Missing fields become empty strings. */
function fromWix(contact) {
  const c = contact || {};
  return {
    id: c.id,
    revision: c.revision,
    firstName: (c.name && c.name.first) || '',
    lastName: (c.name && c.name.last) || '',
    email: (c.email && c.email.email) || '',
    phone: (c.phone && c.phone.phone) || '',
    company: (c.company && c.company.name) || '',
    // Site members have extra Wix restrictions (email can't be changed,
    // can't be deleted from here), so the dashboard shows a badge for them.
    isMember: Boolean(c.memberInfo && c.memberInfo.memberId),
    createdDate: c.createdDate || null,
    updatedDate: c.updatedDate || null,
  };
}

/** Validated form values -> Wix "contact" object for Create Contact. Empty fields are left out. */
function toWixCreate(values) {
  const contact = {};
  if (values.firstName || values.lastName) {
    contact.name = {};
    if (values.firstName) contact.name.first = values.firstName;
    if (values.lastName) contact.name.last = values.lastName;
  }
  if (values.email) contact.email = { email: values.email };
  if (values.phone) contact.phone = { phone: values.phone };
  if (values.company) contact.company = { name: values.company };
  return contact;
}

/**
 * Builds the list of changes for Update Contact by comparing the contact's
 * CURRENT data in Wix with the submitted form values.
 *
 * Why only send changes? Wix contacts have more data than our form shows
 * (job title, phone type, etc.). Sending only what changed, and carrying
 * over the hidden parts (jobTitle, phone tag), avoids wiping data the user
 * never saw.
 *
 * Returns {} when nothing changed.
 */
function buildUpdatePatch(current, values) {
  const before = fromWix(current);
  const patch = {};

  if (values.firstName !== before.firstName || values.lastName !== before.lastName) {
    patch.name = { first: values.firstName, last: values.lastName };
  }

  // Wix stores emails in lowercase, so a change in letter case alone is not a change.
  // To REMOVE an email or phone, Wix needs `null`: an empty string or empty
  // object is rejected with 400 (verified on a real Wix site, 2026-12-13).
  if (values.email.toLowerCase() !== before.email.toLowerCase()) {
    patch.email = values.email ? { email: values.email } : null;
  }

  if (values.phone !== before.phone) {
    if (values.phone) {
      patch.phone = { phone: values.phone };
      if (current.phone && current.phone.tag) patch.phone.tag = current.phone.tag;
    } else {
      patch.phone = null;
    }
  }

  if (values.company !== before.company) {
    patch.company = { name: values.company };
    if (current.company && current.company.jobTitle) patch.company.jobTitle = current.company.jobTitle;
  }

  // Clearing the name or company is sent as an empty string, which Wix
  // accepts and removes (verified by the integration test on a real site).
  return patch;
}

module.exports = { fromWix, toWixCreate, buildUpdatePatch };
