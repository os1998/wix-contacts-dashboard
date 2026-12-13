/**
 * index.js: starts the dashboard server.
 *
 * 1. Loads settings from the .env file (API key, Site ID, port).
 * 2. Stops with a clear message if a required setting is missing.
 * 3. Starts the server on this computer only (127.0.0.1), so other
 *    devices on your network can't open the dashboard.
 *
 * Run it with: npm start
 */
require('dotenv').config();

const { createWixClient } = require('./wixClient');
const { createApp } = require('./app');

const apiKey = (process.env.WIX_API_KEY || '').trim();
const siteId = (process.env.WIX_SITE_ID || '').trim();
const port = Number(process.env.PORT) || 3000;

const missing = [];
if (!apiKey) missing.push('WIX_API_KEY');
if (!siteId) missing.push('WIX_SITE_ID');

if (missing.length > 0) {
  console.error(
    `\nMissing setting(s): ${missing.join(', ')}\n` +
      'Copy .env.example to .env and fill in your Wix API key and Site ID.\n' +
      'See README.md, section "Setup", for where to find them.\n'
  );
  process.exit(1);
}

const wixClient = createWixClient({ apiKey, siteId });
const app = createApp({ wixClient });

const server = app.listen(port, '127.0.0.1', () => {
  console.log(`Wix Contacts Dashboard is running at http://127.0.0.1:${port}`);
  console.log('Press Ctrl+C to stop.');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nPort ${port} is already in use. Stop the other program or set a different PORT in .env.\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
});
