'use strict';

// Used by the knex CLI (`npm run migrate`) and by the jobs.
const { config } = require('./src/config');

module.exports = {
  client: 'mysql2',
  connection: {
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    // AVG() and DECIMAL columns are numbers, not strings.
    decimalNumbers: true,
    // MySQL 8.4 logs in with caching_sha2_password, which needs TLS or the
    // server's public key the first time. See DB_ALLOW_PUBLIC_KEY_RETRIEVAL in
    // .env.example: only for a database on your own machine.
    allowPublicKeyRetrieval: config.db.allowPublicKeyRetrieval,
  },
  pool: { min: 0, max: config.db.poolMax },
  migrations: { directory: './migrations' },
};
