'use strict';

// Checks on a real Galera cluster that the models of a batch insert get the ids
// of their rows while nodes join and leave. MySQL and MariaDB return the id of
// the first row, and objection computes the others from
// `@@auto_increment_increment`, which a cluster sets to its number of nodes.
//
//   node scripts/check-galera.js --old <path to objection 5.17 or older>
//
// Those versions read `@@auto_increment_increment` once, so they must give
// wrong ids here. If they don't, this check can't find the bug, and fails.
//
// Starts the nodes with Docker, and removes them. For the `galera` workflow
// (.github/workflows/galera.yml).

const { execFileSync } = require('node:child_process');
const path = require('node:path');
const Knex = require('knex');

const IMAGE = 'mariadb:11.4';
const NETWORK = 'objection-galera';
const PASSWORD = 'galera';
const NODES = ['galera1', 'galera2', 'galera3'];
const FIRST_NODE_PORT = 33061;
const WAIT_SECONDS = 120;

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' });

function startNode(name) {
  docker(
    ...['run', '--detach', '--name', name, '--hostname', name, '--network', NETWORK],
    ...['--env', `MARIADB_ROOT_PASSWORD=${PASSWORD}`, '--env', 'MARIADB_DATABASE=objection_test'],
    ...(name === NODES[0] ? ['--publish', `127.0.0.1:${FIRST_NODE_PORT}:3306`] : []),
    IMAGE,
    ...(name === NODES[0] ? ['--wsrep-new-cluster'] : []),
    '--wsrep-on=ON',
    '--wsrep-provider=/usr/lib/galera/libgalera_smm.so',
    `--wsrep-cluster-address=gcomm://${NODES.join(',')}`,
    `--wsrep-node-name=${name}`,
    '--wsrep-sst-method=mariabackup',
    `--wsrep-sst-auth=root:${PASSWORD}`,
    '--binlog-format=ROW',
    '--innodb-autoinc-lock-mode=2',
  );
}

function removeNodes() {
  for (const args of [
    ['rm', '--force', '--volumes', ...NODES],
    ['network', 'rm', NETWORK],
  ]) {
    try {
      execFileSync('docker', args, { stdio: 'ignore' });
    } catch {
      // It doesn't exist.
    }
  }
}

function createKnex(client) {
  return Knex({
    client,
    connection: {
      host: '127.0.0.1',
      port: FIRST_NODE_PORT,
      user: 'root',
      password: PASSWORD,
      database: 'objection_test',
    },
    pool: { min: 0, max: 3 },
  });
}

// Waits until the first node says that the cluster has `size` nodes and that it
// takes queries.
async function waitForSize(knex, size) {
  let last;

  for (let second = 0; second < WAIT_SECONDS; ++second) {
    try {
      const [rows] = await knex.raw(
        "show status where `Variable_name` in ('wsrep_cluster_size', 'wsrep_ready')",
      );
      last = Object.fromEntries(rows.map((row) => [row.Variable_name, row.Value]));

      if (last.wsrep_cluster_size === String(size) && last.wsrep_ready === 'ON') {
        return;
      }
    } catch (err) {
      last = err.message;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(`the cluster didn't get ${size} nodes: ${JSON.stringify(last)}`);
}

function createPerson(objection, knex) {
  class Person extends objection.Model {
    static tableName = 'person';

    static get relationMappings() {
      return {
        children: {
          relation: objection.Model.HasManyRelation,
          modelClass: Person,
          join: { from: 'person.id', to: 'person.parentId' },
        },
      };
    }
  }

  return Person.bindKnex(knex);
}

// Inserts a batch and a graph, with names that start with `tag`, and counts the models without the id of their
// row, and the children whose row isn't below their parent's.
async function countWrongIds(Person, tag) {
  const names = ['a', 'b', 'c', 'd', 'e'].map((it) => `${tag} ${it}`);
  const batch = await Person.query().insert(names.map((name) => ({ name })));
  const graph = await Person.query().insertGraph(
    names.map((name) => ({
      name: `${name} parent`,
      children: [{ name: `${name} child 1` }, { name: `${name} child 2` }],
    })),
  );

  const rows = await Person.knex()('person');
  // As text: the drivers return an insert id and an id column as different types.
  const nameOf = new Map(rows.map((row) => [String(row.id), row.name]));
  const models = [...batch, ...graph, ...graph.flatMap((parent) => parent.children)];
  const children = rows.filter((row) => row.name.startsWith(tag) && / child \d$/.test(row.name));

  if (children.length !== 2 * names.length) {
    throw new Error(`expected ${2 * names.length} children, found ${children.length}`);
  }

  return {
    ids: models.filter((model) => nameOf.get(String(model.id)) !== model.name).length,
    parents: children.filter(
      (row) => nameOf.get(String(row.parentId)) !== row.name.replace(/ child \d$/, ' parent'),
    ).length,
  };
}

async function main() {
  const oldAt = process.argv.indexOf('--old');

  if (oldAt === -1 || !process.argv[oldAt + 1]) {
    throw new Error('Usage: node scripts/check-galera.js --old <path to objection 5.17 or older>');
  }

  const current = require('../');
  const old = require(path.resolve(process.argv[oldAt + 1]));
  const checks = [
    { name: 'this checkout, mysql2', objection: current, client: 'mysql2' },
    { name: 'this checkout, mariadb', objection: current, client: 'mariadb' },
    { name: 'the old version, mysql2', objection: old, client: 'mysql2', isOld: true },
  ].map((check) => {
    const knex = createKnex(check.client);
    return { ...check, knex, Person: createPerson(check.objection, knex) };
  });
  const admin = createKnex('mysql2');
  const problems = [];
  let oldWrong = 0;

  // The knex instances stay the same, as in an app that runs all the time.
  async function check(size, step) {
    await waitForSize(admin, size);

    for (const { name, Person, isOld } of checks) {
      const wrong = await countWrongIds(Person, `${step}, ${name},`);
      console.log(
        `| ${step} | ${name} | ${wrong.ids} of 20 models | ${wrong.parents} of 10 children |`,
      );

      if (isOld) {
        oldWrong += wrong.ids;
      } else if (wrong.ids + wrong.parents > 0) {
        problems.push(`${name} gave wrong ids: ${step}`);
      }
    }
  }

  try {
    removeNodes();
    docker('network', 'create', NETWORK);

    startNode(NODES[0]);
    await waitForSize(admin, 1);
    await admin.schema.createTable('person', (table) => {
      table.increments('id');
      table.string('name').notNullable();
      table.integer('parentId').unsigned();
    });

    console.log('| Nodes | Version and client | Wrong ids | Wrong parents |');
    console.log('| --- | --- | --- | --- |');
    await check(1, '1 node');

    // One after the other: a node that gives its data to a new one is busy.
    startNode(NODES[1]);
    await check(2, '2 nodes');
    startNode(NODES[2]);
    await check(3, '3 nodes');
    docker('stop', NODES[2]);
    await check(2, '2 nodes, after one left');
  } catch (err) {
    for (const name of NODES) {
      try {
        execFileSync('docker', ['logs', '--tail', '40', name], {
          stdio: ['ignore', process.stderr, process.stderr],
        });
      } catch {
        // It didn't start.
      }
    }

    throw err;
  } finally {
    await Promise.all([admin, ...checks.map((it) => it.knex)].map((knex) => knex.destroy()));
    removeNodes();
  }

  if (oldWrong === 0) {
    problems.push("the old version gave the right ids, so this check doesn't find the bug");
  }

  if (problems.length > 0) {
    throw new Error(problems.join('\n'));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
