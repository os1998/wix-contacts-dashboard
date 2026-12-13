# Test Results

Project: Wix Contacts Dashboard · Wix Contacts REST API **v5** · API key authentication
Test date: **2026-12-13** · Target: a dedicated Wix **test site** (not production)

This document keeps three kinds of evidence strictly separate:

| Kind | Talks to real Wix? | What it proves |
|---|---|---|
| Automated tests with a **fake** Wix | No | Our code behaves as designed for every scenario, including errors that are hard to trigger for real |
| Browser check with a **fake** Wix | No | The page works: states, dialogs, paging, double-submit protection, mobile layout |
| **Real integration** tests + **manual** QA | **Yes** | The dashboard really works with Wix, and changes persist in Wix |

Passing fake-Wix tests are **not** counted as proof of the real integration.

---

## Summary

| Suite | Result | Real Wix? |
|---|---|---|
| Unit + API tests (`npm test`) | **65 / 65 passed** | No (mocked) |
| Browser check (headless Chromium) | **38 / 38 passed** | No (mocked) |
| Integration run 1 (13 steps) | **13 / 13 passed** | **Yes** |
| Integration run 2 (14 steps, added 9b) | **13 / 14**: 9b failed → **bug found (B1)** | **Yes** |
| Probe: how to clear email/phone | Answer found (`null`) | **Yes** |
| Integration run 3 (after fixing B1) | **14 / 14 passed** | **Yes** |
| Manual QA checklist (13 steps) | **13 / 13 passed** (reported by tester) | **Yes** |

---

## 1. Automated tests with a fake Wix (`npm test`)

- **Result:** 65 tests, 65 passed, 0 failed
- **Where:** run in the project folder (Node.js 22.23.5, Express 5.3.0, dotenv 16.6.1)
- **No credentials used; no request reaches Wix.** A fake `fetch` / fake Wix client returns prepared answers.

| File | Tests | Covers |
|---|---|---|
| `tests/unit/validation.test.js` | 13 | Required fields, email and phone formats, length limits (incl. exactly-at-limit), wrong types, ID and revision formats |
| `tests/unit/wixClient.test.js` | 15 | Exact URLs, HTTP methods, `Authorization` + `wix-site-id` headers, request bodies (cursor paging, `allowDuplicates: false`, revision, `null` for removing fields), Wix error parsing, network failure, timeout, API key never logged |
| `tests/unit/api.test.js` | 37 | Every route; field mapping; invalid IDs / limits / JSON rejected before calling Wix; duplicate (409); revision conflict (our check and Wix's `INVALID_REVISION`); only-changed-fields updates keep hidden job title and phone type; clearing fields; member and owner restrictions (422); 404; Wix down / slow / rate-limited / 500; generic 500 hides internal details; API key and Site ID never in any response or log; security headers |

## 2. Browser check with a fake Wix

- **Result:** 38 checks, 38 passed, no JavaScript errors in the console
- **How:** the real server and page, with an in-memory fake Wix (30 sample contacts), driven by a headless Chromium browser. This was a one-off check during development; the script is not part of the repository.

Checked: list (25 rows per page, page info), Next / Previous and disabled states; empty-form and invalid-field errors; **Save disabled while saving, and pressing Enter again sent only one request**; success notice and refreshed list with the new contact first; duplicate message; edit form prefilled from a fresh read; "No changes to save"; revision conflict message + **Load latest version** restores the stored values, then save succeeds; delete confirmation names the contact, **Cancel is focused by default**, Cancel deletes nothing, Delete disabled while running; site-member delete explained; HTML in a name shown as text (not executed); phone width shows cards with no sideways scrolling; loading, empty, Wix-unreachable and server-not-running states.

## 3. Real integration tests (`RUN_INTEGRATION_TESTS=yes npm run test:integration`)

Run by the tester on macOS (Node.js v26.14.0) against the Wix test site, using the credentials in `.env`. Each run creates one contact named **IntegrationTest ZZ-&lt;timestamp&gt;** and deletes it at the end.

### Run 1: 13 steps, 13 passed (≈10.2 s)
All steps passed: credentials, create, read back directly from Wix, appears first in the list, duplicate refused, update (revision 1 → 2), old revision refused by our API, old revision refused by Wix, clearing company, paging by cursor, delete, 404 after delete, wrong API key.

### Run 2: 14 steps, 13 passed, 1 failed (≈11.3 s)
Added **step 9b: clearing phone and email**. It failed: Wix answered `400`, "email is not a valid email address" and "phone has size 0, expected 1 or more". Wix kept both values, so nothing was lost. → **Bug B1** (below).

### Probe: how does Wix accept removing an email / phone?
A temporary script (since deleted) tried each format on a temporary test contact:

| Request body sent to Update Contact | Wix answer |
|---|---|
| `email: {}` | 400 rejected |
| **`email: null`** | **200, email removed** |
| `email: { email: null }` | 400 rejected |
| `phone: {}` | 400 rejected |
| **`phone: null`** | **200, phone removed** |
| `phone: { phone: null }` | 400 rejected |

The probe contact was deleted afterwards.

### Run 3: after fixing B1, 14 steps, 14 passed (≈11.3 s)
All steps passed, including **step 9b**: our API answered `200`, and reading the contact back directly from Wix showed `email: null, phone: null` with the name kept. Step 8 again confirmed `409 INVALID_REVISION`. The test contact was deleted at the end.

## 4. Manual QA (README → "Manual QA checklist")

- **Result:** 13 / 13 steps passed, as reported by the tester on 2026-12-13, with the Wix dashboard → Contacts open side by side.
- This covers the persistence requirement: contacts created, edited and deleted in the dashboard showed the same changes in the Wix dashboard and after refreshing the page.
- **Observation (not a defect):** one delete attempt showed "Could not reach the dashboard server. Make sure it is running (npm start)". Cause: the server was not running. The message correctly identified the problem; after starting the server, delete worked.
- **Note:** the manual run happened before the B1 fix, so clearing an email or phone in the browser was not part of it.

## 5. Bugs found

| ID | Found by | Problem | Fix | Status |
|---|---|---|---|---|
| B1 | Integration run 2, step 9b | Emptying a contact's email or phone in the edit form failed with a raw Wix 400 error | The server now sends `null` for an emptied email or phone (the only format Wix accepts); unit tests added | **Fixed and verified** on the real site (integration run 3) |

## 6. Real Wix behavior vs. the official docs

| Topic | Docs | Observed on the real site | Effect on the code |
|---|---|---|---|
| Error for an outdated revision | Not listed in the Update Contact errors | `409` with code `INVALID_REVISION` ("Outdated revision for entity id") | Handled by name; integration step 8 requires it |
| Clearing name / company | Not described | An empty string is accepted; company stored as `{}` | Empty string used |
| Clearing email / phone | Not described | Only `null` is accepted; `""` and `{}` are rejected | `null` used (B1 fix) |
| Total count in Query Contacts | — | Not returned | Pager shows "Page N" only (documented limitation) |
| New contact visible in list right away | v5 Query reads contacts directly (no index delay) | Confirmed: the new contact appeared on the first page immediately | — |
| Deleting an already-deleted contact | Not described | `404` | Reported as NOT_FOUND |
| Wrong API key | — | Rejected; our API answers `502 WIX_AUTH_FAILED`, key not echoed | — |

## 7. Not tested / limitations of this testing

- **Site members, owners and contacts with billing subscriptions** (cannot edit member email / cannot delete): tested only with the **fake** Wix (error codes from the official docs), not on the real site.
- **Rate limiting (429), Wix outages and timeouts**: fake Wix only.
- **Large contact lists**: real paging was verified with page size 1 on a small site; the 25-per-page UI paging was verified with the fake Wix (30 contacts).
- **Browsers**: automated check in headless Chromium only; manual QA in the tester's own browser.
- **Concurrent edits**: the conflict flow was tested by changing a contact elsewhere while its edit form was open (fake Wix, and manual step 9 on the real site), not under heavy parallel load.
- **No load, accessibility audit or penetration testing** was performed.
