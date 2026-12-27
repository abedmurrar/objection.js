'use strict';

// Checks on a real cluster that the models of a batch insert get the ids of
// their rows. MySQL and MariaDB return the id of the first row, and objection
// computes the others from `@@auto_increment_increment`. A cluster changes it
// while an app runs:
//
// - `galera`: a Galera cluster of MariaDB sets it to its number of nodes, for
//   all connections, whenever a node joins or leaves.
// - `group`: MySQL's Group Replication sets it to 7 when the group is switched
//   to multi-primary mode, and back to 1, for new connections only.
//
//   node scripts/check-cluster-ids.js --cluster galera --old <path to objection 5.17 or older>
//
// Those versions read `@@auto_increment_increment` once, so they must give
// wrong ids here. If they don't, this check can't find the bug, and fails.
//
// Starts the servers with Docker, and removes them. For the `cluster-ids`
// workflow (.github/workflows/cluster-ids.yml).

const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { parseArgs } = require('node:util');
const Knex = require('knex');

const NETWORK = 'objection-cluster';
const PORT = 33061;
const WAIT_SECONDS = 120;
const POOL_SIZE = 10;
// A run inserts a row for each name, and another one with two children.
const NAMES = ['a', 'b', 'c', 'd', 'e'];

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' });

function startNode(name, { image, env, args, isFirst }) {
  docker(
    ...['run', '--detach', '--name', name, '--hostname', name, '--network', NETWORK],
    ...env.flatMap((it) => ['--env', it]),
    ...(isFirst ? ['--publish', `127.0.0.1:${PORT}:3306`] : []),
    image,
    ...args,
  );
}

const GALERA_NODES = ['galera1', 'galera2', 'galera3'];

function startGaleraNode(name) {
  const isFirst = name === GALERA_NODES[0];

  startNode(name, {
    isFirst,
    image: 'mariadb:11.4',
    env: ['MARIADB_ROOT_PASSWORD=cluster', 'MARIADB_DATABASE=objection_test'],
    args: [
      ...(isFirst ? ['--wsrep-new-cluster'] : []),
      '--wsrep-on=ON',
      '--wsrep-provider=/usr/lib/galera/libgalera_smm.so',
      `--wsrep-cluster-address=gcomm://${GALERA_NODES.join(',')}`,
      `--wsrep-node-name=${name}`,
      '--wsrep-sst-method=mariabackup',
      '--wsrep-sst-auth=root:cluster',
      '--binlog-format=ROW',
      '--innodb-autoinc-lock-mode=2',
    ],
  });
}

// Waits until the first node says that the cluster has `size` nodes and that it
// takes queries.
async function waitForGalera(knex, size) {
  await waitFor(`${size} nodes`, async () => {
    const [rows] = await knex.raw(
      "show status where `Variable_name` in ('wsrep_cluster_size', 'wsrep_ready')",
    );
    const status = new Map(rows.map((row) => [row.Variable_name, row.Value]));
    return status.get('wsrep_cluster_size') === String(size) && status.get('wsrep_ready') === 'ON';
  });
}

const GROUP_NODE = 'group1';

// A group of one server, in single-primary mode, the default.
async function startGroup(knex) {
  startNode(GROUP_NODE, {
    isFirst: true,
    image: 'mysql:8.4',
    env: ['MYSQL_ALLOW_EMPTY_PASSWORD=yes', 'MYSQL_DATABASE=objection_test'],
    args: ['--server-id=3', '--gtid-mode=ON', '--enforce-gtid-consistency=ON'],
  });
  await waitFor('MySQL', () => knex.raw('select 1'));

  for (const sql of [
    "install plugin group_replication soname 'group_replication.so'",
    "set global group_replication_group_name = '5d0c1e4c-0d3f-4a57-9a55-6f1f0c8f6a11'",
    `set global group_replication_local_address = '${GROUP_NODE}:33061'`,
    `set global group_replication_group_seeds = '${GROUP_NODE}:33061'`,
    'set global group_replication_bootstrap_group = ON',
    'start group_replication',
    'set global group_replication_bootstrap_group = OFF',
  ]) {
    await knex.raw(sql);
  }

  await waitForStep(knex, 1);
}

// Waits until the server takes writes and gives new connections this step
// between ids.
async function waitForStep(knex, step) {
  await waitFor(`a step of ${step}`, async () => {
    const [[row]] = await knex.raw(
      'select @@global.auto_increment_increment as step, @@global.super_read_only as readOnly',
    );
    return row.step === step && row.readOnly === 0;
  });
}

// The steps of each cluster: each changes the cluster and says what it did.
const CLUSTERS = {
  galera: {
    nodes: GALERA_NODES,
    password: 'cluster',
    steps: [
      async (knex) => {
        startGaleraNode(GALERA_NODES[0]);
        await waitForGalera(knex, 1);
        return '1 node';
      },
      // One after the other: a node that gives its data to a new one is busy.
      async (knex) => {
        startGaleraNode(GALERA_NODES[1]);
        await waitForGalera(knex, 2);
        return '2 nodes';
      },
      async (knex) => {
        startGaleraNode(GALERA_NODES[2]);
        await waitForGalera(knex, 3);
        return '3 nodes';
      },
      async (knex) => {
        docker('stop', GALERA_NODES[2]);
        await waitForGalera(knex, 2);
        return '2 nodes, after one left';
      },
    ],
  },
  group: {
    nodes: [GROUP_NODE],
    password: '',
    steps: [
      async (knex) => {
        await startGroup(knex);
        return 'single-primary';
      },
      async (knex) => {
        await knex.raw('select group_replication_switch_to_multi_primary_mode()');
        await waitForStep(knex, 7);
        return 'multi-primary';
      },
      async (knex) => {
        await knex.raw('select group_replication_switch_to_single_primary_mode()');
        await waitForStep(knex, 1);
        return 'single-primary again';
      },
    ],
  },
};

async function waitFor(what, isReady) {
  let last;

  for (let second = 0; second < WAIT_SECONDS; ++second) {
    try {
      if (await isReady()) {
        return;
      }
    } catch (err) {
      last = err;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(`waited ${WAIT_SECONDS} seconds for ${what}`, { cause: last });
}

function removeNodes(nodes) {
  for (const args of [
    ['rm', '--force', '--volumes', ...nodes],
    ['network', 'rm', NETWORK],
  ]) {
    try {
      execFileSync('docker', args, { stdio: 'ignore' });
    } catch {
      // It doesn't exist.
    }
  }
}

function printLogs(nodes) {
  for (const name of nodes) {
    try {
      execFileSync('docker', ['logs', '--tail', '40', name], {
        stdio: ['ignore', process.stderr, process.stderr],
      });
    } catch {
      // It didn't start.
    }
  }
}

function createKnex(client, password) {
  return Knex({
    client,
    connection: {
      host: '127.0.0.1',
      port: PORT,
      user: 'root',
      password,
      database: 'objection_test',
    },
    pool: { min: 0, max: POOL_SIZE },
  });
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

// Inserts a batch and a graph, with names that start with `tag`, and counts the
// models without the id of their row, and the children whose row isn't below
// their parent's.
async function countWrongIds(Person, tag) {
  const names = NAMES.map((it) => `${tag} ${it}`);
  const batch = await Person.query().insert(names.map((name) => ({ name })));
  const graph = await Person.query().insertGraph(
    names.map((name) => ({
      name: `${name} parent`,
      children: [{ name: `${name} child 1` }, { name: `${name} child 2` }],
    })),
  );

  const rows = await Person.knex()('person').where('name', 'like', `${tag} %`);
  // As text: the drivers return an insert id and an id column as different types.
  const nameOf = new Map(rows.map((row) => [String(row.id), row.name]));
  const models = [...batch, ...graph, ...graph.flatMap((parent) => parent.children)];
  const children = rows.filter((row) => / child \d$/.test(row.name));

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

// `runs` at once, each on its own connection. Every second one runs in a
// transaction.
async function countAllWrongIds(Person, tag, runs) {
  const counts = await Promise.all(
    Array.from({ length: runs }, (_, i) =>
      i % 2 === 0
        ? countWrongIds(Person, `${tag} ${i}`)
        : Person.transaction((trx) => countWrongIds(Person.bindKnex(trx), `${tag} ${i}`)),
    ),
  );

  return {
    ids: counts.reduce((sum, it) => sum + it.ids, 0),
    parents: counts.reduce((sum, it) => sum + it.parents, 0),
  };
}

async function main() {
  const { values } = parseArgs({
    options: { cluster: { type: 'string' }, old: { type: 'string' } },
  });
  const cluster = CLUSTERS[values.cluster];

  if (!cluster || !values.old) {
    throw new Error(
      'Usage: node scripts/check-cluster-ids.js --cluster galera|group --old <path to objection 5.17 or older>',
    );
  }

  const current = require('../');
  const old = require(path.resolve(values.old));
  const checks = [
    { name: 'this checkout, mysql2', objection: current, client: 'mysql2' },
    { name: 'this checkout, mariadb', objection: current, client: 'mariadb' },
    { name: 'the old version, mysql2', objection: old, client: 'mysql2', isOld: true },
  ].map((check) => {
    // One for all steps, as in an app that runs all the time.
    const knex = createKnex(check.client, cluster.password);
    return { ...check, knex, Person: createPerson(check.objection, knex) };
  });
  const admin = createKnex('mysql2', cluster.password);
  const problems = [];
  let oldWrong = 0;

  try {
    removeNodes(cluster.nodes);
    docker('network', 'create', NETWORK);

    for (const [i, changeCluster] of cluster.steps.entries()) {
      const step = await changeCluster(admin);

      if (i === 0) {
        await admin.schema.createTable('person', (table) => {
          table.increments('id');
          table.string('name').notNullable();
          table.integer('parentId').unsigned();
        });
        console.log('| Cluster | Version and client | Wrong ids | Wrong parents |');
        console.log('| --- | --- | --- | --- |');
      }

      // More than in the step before, so that the pool has connections from
      // before and after the change of the cluster.
      const runs = 2 * (i + 1);

      for (const { name, Person, isOld } of checks) {
        const wrong = await countAllWrongIds(Person, `${step}, ${name},`, runs);
        const models = runs * NAMES.length * 4;
        const children = runs * NAMES.length * 2;
        console.log(
          `| ${step} | ${name} | ${wrong.ids} of ${models} models | ${wrong.parents} of ${children} children |`,
        );

        if (isOld) {
          oldWrong += wrong.ids;
        } else if (wrong.ids + wrong.parents > 0) {
          problems.push(`${name} gave wrong ids: ${step}`);
        }
      }
    }
  } catch (err) {
    printLogs(cluster.nodes);
    throw err;
  } finally {
    await Promise.all([admin, ...checks.map((it) => it.knex)].map((knex) => knex.destroy()));
    removeNodes(cluster.nodes);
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
