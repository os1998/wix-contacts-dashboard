/**
 * Tests for server/validation.js (the form rules).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateContactInput, hasErrors, isValidContactId, isValidRevision } = require('../../server/validation');

test('accepts a complete valid contact and trims spaces', () => {
  const { errors, value } = validateContactInput({
    firstName: '  Emily ',
    lastName: 'Carter',
    email: ' emily.carter@example.com ',
    phone: '+1 (415) 555-2671',
    company: 'Bright Ideas Co.',
  });
  assert.deepEqual(errors, {});
  assert.equal(value.firstName, 'Emily');
  assert.equal(value.email, 'emily.carter@example.com');
});

test('accepts a contact with only one identifying field', () => {
  for (const field of ['firstName', 'lastName', 'email', 'phone']) {
    const input = { firstName: 'Ann', lastName: 'Lee', email: 'ann@example.com', phone: '0501234567' };
    const only = { [field]: input[field] };
    assert.deepEqual(validateContactInput(only).errors, {}, `only ${field} should be valid`);
  }
});

test('rejects an empty contact', () => {
  const { errors } = validateContactInput({ firstName: '', lastName: '   ', email: '', phone: '' });
  assert.ok(errors.form);
});

test('rejects a contact with only a company (Wix needs name, email or phone)', () => {
  const { errors } = validateContactInput({ company: 'Acme' });
  assert.ok(errors.form);
});

test('rejects invalid email addresses', () => {
  for (const email of ['plainaddress', 'a@b', '@example.com', 'name@', 'two words@example.com', 'a@@example.com']) {
    const { errors } = validateContactInput({ email });
    assert.ok(errors.email, `"${email}" should be rejected`);
  }
});

test('rejects invalid phone numbers', () => {
  assert.ok(validateContactInput({ phone: '05x-1234567' }).errors.phone, 'letters');
  assert.ok(validateContactInput({ phone: '12345' }).errors.phone, 'too few digits');
  assert.ok(validateContactInput({ phone: '1234567890123456' }).errors.phone, 'too many digits');
  assert.equal(validateContactInput({ phone: '+972 50-123-4567' }).errors.phone, undefined);
});

test('rejects values longer than the Wix limits', () => {
  const { errors } = validateContactInput({
    firstName: 'a'.repeat(1001),
    lastName: 'b'.repeat(1001),
    company: 'c'.repeat(1001),
    email: 'x'.repeat(310) + '@example.com', // 322 characters
  });
  assert.ok(errors.firstName);
  assert.ok(errors.lastName);
  assert.ok(errors.company);
  assert.ok(errors.email);
});

test('accepts values exactly at the limits', () => {
  const { errors } = validateContactInput({ firstName: 'a'.repeat(1000), company: 'c'.repeat(1000) });
  assert.deepEqual(errors, {});
});

test('rejects fields that are not text', () => {
  const { errors } = validateContactInput({ firstName: 123, email: ['a@b.com'], phone: { n: 1 } });
  assert.ok(errors.firstName);
  assert.ok(errors.email);
  assert.ok(errors.phone);
});

test('rejects input that is not an object', () => {
  for (const input of [null, undefined, 'text', 42, ['a']]) {
    assert.ok(validateContactInput(input).errors.form);
  }
});

test('hasErrors', () => {
  assert.equal(hasErrors({}), false);
  assert.equal(hasErrors({ email: 'bad' }), true);
});

test('isValidContactId accepts only GUIDs', () => {
  assert.equal(isValidContactId('085ccffa-6686-427f-a310-9b5e3058ebbc'), true);
  assert.equal(isValidContactId('not-an-id'), false);
  assert.equal(isValidContactId('../../etc/passwd'), false);
  assert.equal(isValidContactId(''), false);
  assert.equal(isValidContactId(undefined), false);
});

test('isValidRevision accepts whole numbers only', () => {
  assert.equal(isValidRevision('3'), true);
  assert.equal(isValidRevision(3), true);
  assert.equal(isValidRevision('0'), true);
  assert.equal(isValidRevision('-1'), false);
  assert.equal(isValidRevision('abc'), false);
  assert.equal(isValidRevision(''), false);
  assert.equal(isValidRevision(1.5), false);
  assert.equal(isValidRevision(undefined), false);
});
