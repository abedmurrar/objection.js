'use strict';

const { config } = require('./config');
const { destroyAll } = require('./db');
const { createApp } = require('./app');

if (!config.adminToken) {
  console.warn('ADMIN_TOKEN is not set: the /tenants routes refuse every request');
}

const server = createApp().listen(config.port, () => {
  console.log(`Listening on http://localhost:${config.port}`);
});

// Stops taking requests, lets the running ones finish, then closes the pools
// of the control database and of every tenant.
function shutdown(signal) {
  console.log(`${signal}: shutting down`);

  server.close(async () => {
    await destroyAll();
    process.exit(0);
  });

  // Don't wait forever for keep-alive connections.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
