# Wix Contacts Dashboard

A small, standalone dashboard to **view, create, edit and delete the contacts of a Wix website**, using the official Wix Contacts REST API with **API key authentication**.

Wix is the only source of truth: the dashboard has no database and no hardcoded data. Every list, create, edit and delete goes straight to your Wix site.

---

## Contents
- [Features](#features)
- [Architecture](#architecture)
- [Prerequisites](#prerequisites)
- [Setup](#setup)
- [Running the dashboard](#running-the-dashboard)
- [Environment variables](#environment-variables)
- [Project structure](#project-structure)
- [How it handles the tricky parts](#how-it-handles-the-tricky-parts)
- [Testing](#testing)
- [Security notes](#security-notes)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)
- [Publishing to GitHub](#publishing-to-github)
- [Official documentation](#official-documentation)

---

## Features

- **List contacts** from your Wix site, newest first, 25 per page, with Next / Previous paging
- **Create** a contact: first name, last name, email, phone, company
- **Edit** a contact (always starts from the latest copy in Wix)
- **Delete** a contact, with a confirmation step (Wix keeps it in its trash bin for 90 days)
- **Validation** in the browser (instant) and again on the server (can't be bypassed)
- **Duplicate protection**: Wix refuses a second contact with the same email or phone; the dashboard explains why
- **Conflict protection**: if someone else changes a contact while you are editing it, your save is stopped instead of overwriting their change, and you can load the latest version
- **Clear states**: loading, empty, error, success messages
- **No double submissions**: buttons are disabled while a request is running
- **Responsive**: table on desktop, cards on phones
- Site members are marked with a **Member** badge (Wix restricts editing their email and deleting them)

## Architecture

```
┌──────────────────────┐      ┌──────────────────────────┐      ┌─────────────────────┐
│  Browser             │      │  Local Node.js server    │      │  Wix Contacts API   │
│  public/ (HTML/CSS/JS)│ ───► │  server/ (Express)        │ ───► │  wixapis.com (v5)   │
│  no secrets here     │ /api │  holds API key + Site ID │      │                     │
└──────────────────────┘      └──────────────────────────┘      └─────────────────────┘
```

- The **browser** only calls our own server (`/api/contacts...`). It never talks to Wix directly, so the API key is never sent to the browser.
- The **server** checks the input, adds the secret headers (`Authorization: <API key>` and `wix-site-id: <Site ID>`), calls Wix, and turns Wix's answer (or error) into simple JSON.
- **Wix** stores the data.

### Why Contacts API v5 (not v4)?
Wix currently has two versions of the Contacts API. This project uses **v5** for all operations because:
1. Wix's own guides recommend v5 for updates (v4 uses a different, more nested format).
2. v4's Query reads a search index that can lag a few seconds behind, so a contact you just created might be missing from the list. v5's Query reads the contacts directly, so the list is up to date right after a change.

### Our API (what the browser calls)

| Method & path | What it does | Wix call(s) |
|---|---|---|
| `GET /api/contacts?limit=25&cursor=…` | One page of contacts | `POST /contacts/v5/contacts/query` |
| `GET /api/contacts/:id` | One contact (used before editing) | `GET /contacts/v5/contacts/{id}` |
| `POST /api/contacts` | Create | `POST /contacts/v5/contacts` |
| `PATCH /api/contacts/:id` | Update (body must include `revision`) | `GET` then `PATCH /contacts/v5/contacts/{id}` |
| `DELETE /api/contacts/:id` | Delete (to Wix trash bin) | `DELETE /contacts/v5/contacts/{id}` |
| `GET /api/health` | Server is running | none |

Errors always look like `{ "error": { "code": "…", "message": "…" } }`. Main codes:

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Input broke a rule; `fieldErrors` says which field |
| 400 | `INVALID_CONTACT_ID`, `INVALID_LIMIT`, `INVALID_JSON` | Bad request |
| 400 | `WIX_REJECTED_INPUT` | Wix refused the data (Wix's reason is included) |
| 404 | `NOT_FOUND` | Contact doesn't exist (e.g. already deleted) |
| 409 | `DUPLICATE_CONTACT` | Email or phone already used by another contact |
| 409 | `REVISION_CONFLICT` | Contact changed elsewhere since you opened it |
| 422 | `MEMBER_EMAIL_LOCKED`, `CANNOT_DELETE_MEMBER`, `CANNOT_DELETE_OWNER`, `CANNOT_DELETE_SUBSCRIBER` | Wix restrictions on site members, owners, and contacts with subscriptions |
| 502 | `WIX_AUTH_FAILED` | Wix rejected the API key / Site ID / permissions |
| 502/503/504 | `WIX_ERROR`, `WIX_UNREACHABLE`, `WIX_RATE_LIMITED`, `WIX_TIMEOUT` | Wix is down, unreachable, busy or slow |

## Prerequisites

- **Node.js 18 or newer** (developed with Node 26; check with `node -v`)
- A **Wix site** to manage. Use a **dedicated test site** while trying this out.
- You must be the **owner or co-owner** of the Wix account that owns the site (only they can create API keys, and site-level calls only work with keys from the owning account).

## Setup

### 1. Install the packages
```bash
cd wix-contacts-dashboard
npm install
```
Only two packages are installed: `express` (web server) and `dotenv` (reads `.env`).

### 2. Create a Wix API key
1. Go to the **API Keys Manager**: https://manage.wix.com/account/api-keys
2. Create a new key.
3. **Permissions:** give it the **Contacts** permissions (read contacts and manage contacts).
4. **Sites:** limit it to the site you want to manage (your test site), not all sites.
5. Copy the key and keep it private. Treat it like a password.

### 3. Find your Site ID
Open the site's dashboard in your browser. The Site ID is the long ID right after `/dashboard/` in the address bar, for example:
`https://manage.wix.com/dashboard/`**`1a2b3c4d-1234-4abc-9def-0123456789ab`**`/home`

### 4. Create your `.env` file
```bash
cp .env.example .env
```
Open `.env` and fill in:
```
WIX_API_KEY=<your API key>
WIX_SITE_ID=<your Site ID>
PORT=3000
```
`.env` is listed in `.gitignore`, so it is never committed. Never put real values in `.env.example`.

## Running the dashboard

```bash
npm start
```
Then open **http://127.0.0.1:3000** in your browser. Stop the server with `Ctrl+C`.

If a setting is missing, the server stops right away and tells you which one.

## Environment variables

| Name | Required | Description |
|---|---|---|
| `WIX_API_KEY` | Yes | API key from the Wix API Keys Manager, with Contacts permissions |
| `WIX_SITE_ID` | Yes | ID of the Wix site whose contacts you manage |
| `PORT` | No | Port for the dashboard (default `3000`) |
| `RUN_INTEGRATION_TESTS` | Only for real tests | Set to `yes` on the command line to confirm the site is a test site (see [Testing](#testing)) |

## Project structure

```
wix-contacts-dashboard/
├── server/
│   ├── index.js          Starts the server; reads .env; stops if settings are missing
│   ├── app.js            Our API routes (/api/contacts...), static files, error handler
│   ├── wixClient.js      The ONLY file that talks to Wix (adds headers, timeouts, errors)
│   ├── validation.js     Input rules, shared by the server AND the browser
│   ├── contactMapper.js  Converts Wix's nested contact format <-> the dashboard's flat format
│   └── errors.js         Turns any error into a clear, safe JSON message
├── public/
│   ├── index.html        Page layout (table, form dialog, delete dialog)
│   ├── styles.css        Look and responsive layout
│   └── app.js            Page behavior (loading, paging, forms, messages)
├── tests/
│   ├── unit/             Automated tests with a FAKE Wix (fast, safe, no credentials)
│   └── integration/      Real tests against your Wix TEST site (opt-in)
├── .env.example          Template for your credentials (no real values)
├── .gitignore            Keeps .env and node_modules out of Git
├── package.json          Packages and commands (npm start / npm test)
├── README.md             This file
└── TEST_RESULTS.md       Recorded test results and limitations
```

## How it handles the tricky parts

**Revisions (preventing overwrites).** Every Wix contact has a `revision` number that goes up on each change, and Wix requires the current revision with every update.
1. When you click **Edit**, the dashboard fetches the latest copy from Wix (with its revision).
2. When you **Save**, the server first re-reads the contact. If the revision no longer matches, someone changed it meanwhile, so the save is stopped with "changed somewhere else" and a **Load latest version** button appears.
3. Wix checks the revision again on its side (`409 INVALID_REVISION`), which covers a change happening in the split second between steps 2 and 3.

**Only changed fields are sent.** Wix contacts hold more data than this form shows (job title, phone type, addresses...). Sending only the changed fields, and keeping hidden parts like the job title, avoids wiping data you never saw.

**Clearing a field.** If you empty a field while editing, Wix removes it. Wix only accepts removing an email or phone when it's sent as `null` (an empty string is rejected), so the server does that automatically. This isn't in the Wix docs; it was verified on a real site (see `TEST_RESULTS.md`).

**Duplicates.** Wix refuses a new contact whose main email or main phone is already used (`409 DUPLICATE_CONTACT_EXISTS`). This protection is kept on (`allowDuplicates: false`), and the message tells the user what happened. Wix stores emails in lowercase, so `Ann@Example.com` and `ann@example.com` count as the same.

**Paging.** Wix v5 uses cursors (bookmarks) instead of page numbers, with at most 100 contacts per page. The dashboard keeps the cursors of the pages you've seen, so Previous works too. If a page becomes empty (for example after deleting its last contact), it moves back one page.

**Validation rules** (same in browser and server):
- At least one of first name, last name, email or phone (Wix requirement; company alone isn't enough)
- Email: `name@domain.tld` format, max 320 characters
- Phone: digits, spaces and `+ - ( ) .` only, 6–15 digits
- Names and company: max 1000 characters
- Spaces at the start/end are removed

## Testing

### Automated tests with a fake Wix (`npm test`)
```bash
npm test
```
These run in a second, need no credentials, and **never contact Wix**. They cover the validation rules, the exact requests sent to Wix (URLs, headers, bodies), every API route, duplicates, revision conflicts, not found, member restrictions, Wix being down / slow / rejecting the key, and checks that the API key never appears in any response or log.

> These prove that **our code** behaves correctly. They do **not** prove that the real Wix behaves as expected; that's what the integration test is for.

### Real integration test against your Wix TEST site
```bash
RUN_INTEGRATION_TESTS=yes npm run test:integration
```
Uses the credentials in `.env`. It creates one clearly labelled contact (**IntegrationTest ZZ-<timestamp>**, `@example.com` email), then checks: create → read back directly from Wix → shown in list → duplicate refused → update → old revision refused (by us and by Wix) → clearing fields → paging → delete → 404 afterwards → wrong API key. It deletes the test contact at the end even if a step fails (it then sits in the Wix trash bin for 90 days).

Without `RUN_INTEGRATION_TESTS=yes`, every integration test is **skipped**: a safety gate so it never runs against a site by accident. **Only run it against a test site.**

### Manual QA checklist
Run `npm start`, open the dashboard, and also keep your site's **Wix dashboard → Contacts** open in another tab.

| # | Steps | Expected |
|---|---|---|
| 1 | Open the dashboard | Your Wix contacts are listed, newest first |
| 2 | Add contact with only a company | Error: enter at least a name, email or phone |
| 3 | Add contact with email `abc` | Field error under Email; nothing is sent |
| 4 | Add a valid contact, double-click Save quickly | One contact created; "Contact created." |
| 5 | Refresh the browser page | The new contact is still there |
| 6 | Check Wix dashboard → Contacts | The same contact exists with the same details |
| 7 | Add another contact with the same email | "already exists" message; no second contact |
| 8 | Edit the contact's company, save, refresh the page | New company shown; also in Wix dashboard |
| 9 | Open Edit; in the Wix dashboard change that contact; then Save in our dashboard | "changed somewhere else" + Load latest version; nothing overwritten |
| 10 | Delete the contact; click Cancel first | Nothing deleted |
| 11 | Delete again and confirm; refresh the page | Gone from the list and from Wix contacts (it's in the Wix trash) |
| 12 | Stop the server (`Ctrl+C`), click Refresh in the page | "Could not reach the dashboard server…" |
| 13 | Narrow the window to phone width | Rows become cards, no sideways scrolling |

## Security notes

- The API key and Site ID live **only** in `.env` on your machine. They are read by the server and never sent to the browser.
- `.env` is in `.gitignore`. `.env.example` only contains empty placeholders.
- Server logs show only method, path, status and Wix error code, never request headers or the key. An automated test checks this.
- Contact data is inserted into the page as plain text, so HTML or script in a contact's name is shown, not executed.
- The server listens on `127.0.0.1` only, so other devices on your network can't open it.
- Use an API key **limited to the one site** you manage, with only the Contacts permissions. If a key leaks, delete it in the API Keys Manager and create a new one.

## Known limitations

- **No login.** Anyone who can open the server's address can manage the contacts. It's designed to run locally on your own computer, not on a public server.
- **No total count.** The Wix v5 Query doesn't return a total number of contacts, so the pager shows "Page N" only.
- **No search or sorting options.** Contacts are shown newest first.
- **Only the five main fields** are editable. Other Wix data (job title, addresses, labels, extra emails/phones...) isn't shown, but it is preserved when you edit.
- **Site members**: Wix doesn't allow changing a member's email or deleting a member through this API; the dashboard explains this instead.
- **Delete is a soft delete**: Wix keeps deleted contacts in its trash bin for 90 days; restoring them is done in the Wix dashboard.
- Saved page cursors could become invalid after many changes; if a later page fails to load, use **Go to first page**.

## Troubleshooting

| Problem | Fix |
|---|---|
| `Missing setting(s): WIX_API_KEY…` | Create `.env` from `.env.example` and fill in both values |
| "Wix rejected the credentials" | Check the key and Site ID; the key must have Contacts permissions, include this site, and come from the account that **owns** the site |
| `Port 3000 is already in use` | Stop the other program or set `PORT=3001` in `.env` |
| "Could not reach the dashboard server" | The server isn't running; run `npm start` |
| "Could not connect to Wix" | Check your internet connection |

## Publishing to GitHub

Before your first commit, make sure secrets are excluded:
```bash
git init
git status            # .env and node_modules/ must NOT be listed
git add .
git status            # double-check again before committing
git commit -m "Wix Contacts Dashboard"
```
If `.env` ever shows up in `git status`, stop and check `.gitignore`. If a key was ever committed or pushed, **delete that key in the Wix API Keys Manager** and create a new one; removing the file afterwards isn't enough.

## Official documentation

- Wix API keys, overview: https://dev.wix.com/docs/overview/auth-permissions/authentication-methods.md
- Make REST API calls with an API key: https://dev.wix.com/docs/go-headless/authentication/admin/make-rest-api-calls-with-an-api-key.md
- About API keys (finding site IDs): https://dev.wix.com/docs/api-reference/articles/authentication/api-keys/about-api-keys.md
- Wix API Keys Manager: https://manage.wix.com/account/api-keys
- Contacts v5 reference: https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts-v5.md
  - Query Contacts: https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts-v5/query-contacts.md
  - Get Contact: https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts-v5/get-contact.md
  - Create Contact: https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts-v5/create-contact.md
  - Update Contact: https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts-v5/update-contact.md
  - Delete Contact: https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts-v5/delete-contact.md
  - Matching contacts / duplicates: https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/contacts-v5/matching-contacts.md
- Find Contacts guide (v4 vs v5, paging, index delay): https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/skills/find-contacts.md
- Update a Contact guide: https://dev.wix.com/docs/api-reference/crm/members-contacts/contacts/skills/update-a-contact.md
- Node.js test runner: https://nodejs.org/api/test.html
- Express: https://expressjs.com/
