'use strict';

const { config } = require('./config');
const { knex } = require('./db');
const { createApp } = require('./app');

const server = createApp().listen(config.port, () => {
  console.log(`Listening on http://localhost:${config.port}`);
});

// Stops taking requests, lets the running ones finish, then closes the pool.
function shutdown(signal) {
  console.log(`${signal}: shutting down`);

  server.close(async () => {
    await knex.destroy();
    process.exit(0);
  });

  // Don't wait forever for keep-alive connections.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
