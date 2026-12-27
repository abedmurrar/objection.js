const knex = require('knex');

// DATABASES environment variable can contain a comma separated list
// of databases to setup. Defaults to all databases.
const DATABASES = (process.env.DATABASES && process.env.DATABASES.split(',')) || [
  'postgres',
  'mysql',
  'mariadb10',
  'mariadb11',
  'mariadb13',
];

// The MariaDB versions, on the ports of docker-compose.yml.
const MARIADB_PORTS = { mariadb10: 3307, mariadb11: 3308, mariadb13: 3309 };

async function setup() {
  if (DATABASES.includes('postgres')) {
    const postgres = await createKnex({
      client: 'postgres',

      connection: {
        user: 'postgres',
        host: 'localhost',
        database: 'postgres',
      },
    });

    await postgres.raw('DROP DATABASE IF EXISTS objection_test');
    await postgres.raw('DROP USER IF EXISTS objection');
    await postgres.raw('CREATE USER objection SUPERUSER');
    await postgres.raw('CREATE DATABASE objection_test');

    await postgres.destroy();
  }

  if (DATABASES.includes('mysql')) {
    const mysql = await createKnex({
      client: 'mysql2',

      connection: {
        user: 'root',
        host: 'localhost',
      },
    });

    await mysql.raw('DROP DATABASE IF EXISTS objection_test');
    await mysql.raw('DROP USER IF EXISTS objection');
    await mysql.raw('CREATE USER objection');
    await mysql.raw('GRANT ALL PRIVILEGES ON *.* TO objection');
    await mysql.raw('CREATE DATABASE objection_test');

    // MySQL 9.6 moved MD5() and SHA1() to a component.
    const [[{ version }]] = await mysql.raw('SELECT VERSION() AS version');
    const urn = 'file://component_classic_hashing';

    if (Number.parseFloat(version) >= 9.6) {
      const [installed] = await mysql.raw('SELECT 1 FROM mysql.component WHERE component_urn = ?', [
        urn,
      ]);

      if (installed.length === 0) {
        await mysql.raw(`INSTALL COMPONENT '${urn}'`);
      }
    }

    await mysql.destroy();
  }

  for (const [name, port] of Object.entries(MARIADB_PORTS)) {
    if (!DATABASES.includes(name)) {
      continue;
    }

    const mariadb = await createKnex({
      client: 'mariadb',

      connection: {
        user: 'root',
        host: '127.0.0.1',
        port,
      },
    });

    await mariadb.raw('DROP DATABASE IF EXISTS objection_test');
    await mariadb.raw("DROP USER IF EXISTS objection@'%'");
    await mariadb.raw("CREATE USER objection@'%'");
    await mariadb.raw("GRANT ALL PRIVILEGES ON *.* TO objection@'%'");
    await mariadb.raw('CREATE DATABASE objection_test');

    await mariadb.destroy();
  }
}

async function createKnex(config) {
  const startTime = new Date();

  while (true) {
    try {
      const knexInstance = knex(config);
      await knexInstance.raw('SELECT 1');
      return knexInstance;
    } catch (err) {
      const now = new Date();

      if (now.getTime() - startTime.getTime() > 60000) {
        process.exit(1);
      } else {
        console.log(`failed to connect to ${config.client}. Trying again soon`);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }
}

setup();
