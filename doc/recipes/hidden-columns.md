# Hidden columns

Some columns should never reach a response, like a password hash or the secret of an API token, even though the app reads them to check a password. This page keeps such a column out of the JSON of a model on every database, and out of the queries too on MySQL and MariaDB. The examples use the [example schema](/guide/example-schema.md), with one more column:

```js
await knex.schema.alterTable('people', (table) => {
  table.string('passwordHash', 100);
});

await Person.query().findById(1).patch({ passwordHash: 'hash-of-ada' });
```

## Out of every response

[$formatJson()](/api/model/instance-methods.html#formatjson) shapes the JSON of a model, which `toJSON()` and `JSON.stringify()` give, so a response of an API gets it however the model was loaded. Remove the column there:

```js
class Account extends Person {
  $formatJson(json) {
    json = super.$formatJson(json);
    delete json.passwordHash;
    return json;
  }
}

const ada = await Account.query().findById(1);

console.log(ada.passwordHash); // hash-of-ada
console.log(JSON.stringify(ada).includes('passwordHash')); // false
```

<!-- doc-test: run
const assert = require('node:assert/strict');
assert.equal(ada.passwordHash, 'hash-of-ada');
assert.equal('passwordHash' in ada.toJSON(), false);
assert.equal(JSON.stringify(ada).includes('hash-of-ada'), false);
-->

The model still has the value, so code that checks a password reads `ada.passwordHash`.

## Out of the queries on MySQL and MariaDB

MySQL 8.0.23+ and MariaDB 10.3+ have `INVISIBLE` columns, which `select *` leaves out. Every query that doesn't name the column leaves it out, so the value isn't even read:

<!-- doc-test: only mysql -->

```js
await knex.raw('alter table ?? modify ?? varchar(100) invisible', ['people', 'passwordHash']);

const ada = await Person.query().findById(1);
console.log('passwordHash' in ada); // false

const mentees = await Person.query().findById(1).withGraphJoined('mentees');
console.log('passwordHash' in mentees); // false

// Named, it's read.
const login = await Person.query().findById(1).select('id', 'passwordHash');
console.log(login.passwordHash); // hash-of-ada
```

<!-- doc-test: run
if (['mysql', 'mysql2', 'mariadb'].includes(knex.client.config.client)) {
  const assert = require('node:assert/strict');
  assert.equal('passwordHash' in ada, false);
  assert.equal('passwordHash' in mentees, false);
  assert.ok(mentees.mentees.every((mentee) => !('passwordHash' in mentee)));
  assert.equal(login.passwordHash, 'hash-of-ada');
}
-->

`withGraphJoined()` lists the columns of each table by name, and leaves the invisible ones out since 5.14: before, a joined graph returned them. [columnInfo()](/api/query-builder/find-methods.html#columninfo) still lists them. Inserts and updates write an invisible column like any other.

PostgreSQL and SQLite have no invisible columns. There, name the columns that a query reads with `select()`, or read the table through a view without the column, and keep `$formatJson()` as the last guard.

## Related recipes

- [Values and structure](/recipes/values-and-structure.md): which arguments are bound and which become SQL.
- [Filtering and sorting](/recipes/filtering-and-sorting.md): sorting only by the columns that a request may name.
