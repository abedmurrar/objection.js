const createKnex = require('knex');

// Types of PostgreSQL: date, timestamp and timestamptz.
const DATE_TYPES = [1082, 1114, 1184];

// A knex like that of the tests, whose driver returns dates as texts. Apps set it
// to keep the time zone out of their dates: `dateStrings` of MySQL and MariaDB, or
// a type parser of PostgreSQL.
function createDateTextsKnex(session) {
  const { knexConfig } = session.opt;
  const settings = session.isPostgres()
    ? {
        types: {
          getTypeParser: (type, format) =>
            DATE_TYPES.includes(type)
              ? (text) => text
              : require('pg').types.getTypeParser(type, format),
        },
      }
    : { dateStrings: true };

  return createKnex({ ...knexConfig, connection: { ...knexConfig.connection, ...settings } });
}

module.exports = { createDateTextsKnex };
