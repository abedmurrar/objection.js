# Custom id column

Name of the identifier column can be changed by setting the static [idColumn](/api/model/static-properties.html#static-idcolumn) property of a model class. Composite key can be defined by using an array of column names.

```js
class Movie extends Model {
  static get idColumn() {
    return 'movie_id';
  }
}
```

Composite key:

```js
class MovieActor extends Model {
  static get idColumn() {
    return ['movieId', 'personId'];
  }
}
```

## UUIDs as ids

`$beforeInsert()` can give each new row its id, also the rows of a graph:

```js
const { randomUUID } = require('node:crypto');

await knex.schema.createTable('theaters', (table) => {
  table.uuid('id').primary();
  table.string('name').notNullable();
});

class Theater extends Model {
  static tableName = 'theaters';

  async $beforeInsert(context) {
    await super.$beforeInsert(context);
    this.id ??= randomUUID();
  }
}

const theater = await Theater.query().insert({ name: 'Rialto' });
console.log(theater.id); // '9b2d3c0e-4b0f-4b8e-8a57-0f7c1d2e3f4a', for example
```

<!-- doc-test: run
const storedTheater = await Theater.query().findById(theater.id);
if (storedTheater?.name !== 'Rialto' || theater.id.length !== 36) {
  throw new Error(`unexpected theater: ${JSON.stringify(storedTheater)}`);
}
-->

knex's `table.uuid()` is a `uuid` column on PostgreSQL, and a `char(36)` one on MySQL, MariaDB and SQLite.

### UUIDs from the database

The default of the column can give the id instead, like `gen_random_uuid()` on PostgreSQL, or `(uuid())` on MySQL and MariaDB. The models get it, and `insertGraph()` relates the rows by it:

<!-- doc-test: only mysql -->

```js
await knex.schema.createTable('festivals', (table) => {
  table.uuid('id').primary().defaultTo(knex.raw('(uuid())'));
  table.string('name').notNullable();
});

class Festival extends Model {
  static tableName = 'festivals';
}

const festival = await Festival.query().insert({ name: 'Night Reels' });
console.log(festival.id); // '1f0c9a52-e5b1-11f0-8d3e-0242ac110002', for example
```

<!-- doc-test: run
if (typeof festival !== 'undefined') {
  const stored = await Festival.query().findById(festival.id);
  if (stored?.name !== 'Night Reels' || festival.id.length !== 36) {
    throw new Error(`unexpected festival: ${JSON.stringify(stored)}`);
  }
}
-->

MySQL doesn't return such an id, so objection reads the UUID before the insert, with a query of its own. See [Ids that aren't AUTO_INCREMENT](/fork/mysql.md#ids-that-aren-t-auto-increment) for the other defaults. The app can write the SQL itself too, like `insertGraph({ id: raw('uuid()'), ... })`. `$beforeInsert()` needs no such query, and works the same on every database.

### BINARY(16) on MySQL and MariaDB

As `BINARY(16)`, a UUID takes 16 bytes instead of 36, in the table, in each index and in each foreign key. knex's `useBinaryUuid` option creates such a column, and the drivers return its values as `Buffer`s. Relations, `insertGraph()` and `upsertGraph()` compare `Buffer`s by their bytes, so they work as with other ids.

The JSON of a `Buffer` is an object, `{ type: 'Buffer', data: [155, 45, ...] }`, which finds no row when a client sends it back. So the models below write the ids as text in their JSON, and read them back from it:

<!-- doc-test: only mysql -->

```js
const { randomUUID } = require('node:crypto');

const toBinary = (uuid) => Buffer.from(uuid.replaceAll('-', ''), 'hex');
const toText = (id) => id.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');

await knex.schema.createTable('cinemas', (table) => {
  table.uuid('id', { useBinaryUuid: true }).primary();
  table.string('name').notNullable();
});
await knex.schema.createTable('screens', (table) => {
  table.uuid('id', { useBinaryUuid: true }).primary();
  table.uuid('cinemaId', { useBinaryUuid: true }).notNullable().references('cinemas.id');
  table.integer('seats').notNullable();
});

class BinaryIdModel extends Model {
  // The columns with a UUID, also those of foreign keys.
  static uuidColumns = ['id'];

  async $beforeInsert(context) {
    await super.$beforeInsert(context);
    this.id ??= toBinary(randomUUID());
  }

  $parseJson(json, options) {
    const parsed = { ...super.$parseJson(json, options) };

    for (const column of this.constructor.uuidColumns) {
      if (typeof parsed[column] === 'string') {
        parsed[column] = toBinary(parsed[column]);
      }
    }

    return parsed;
  }

  $formatJson(json) {
    const formatted = super.$formatJson(json);

    for (const column of this.constructor.uuidColumns) {
      if (Buffer.isBuffer(formatted[column])) {
        formatted[column] = toText(formatted[column]);
      }
    }

    return formatted;
  }
}

class Screen extends BinaryIdModel {
  static tableName = 'screens';
  static uuidColumns = ['id', 'cinemaId'];
}

class Cinema extends BinaryIdModel {
  static tableName = 'cinemas';

  static relationMappings = () => ({
    screens: {
      relation: Model.HasManyRelation,
      modelClass: Screen,
      join: { from: 'cinemas.id', to: 'screens.cinemaId' }
    }
  });
}
```

A graph can now go to a client and come back:

<!-- doc-test: only mysql -->

```js
const cinema = await Cinema.query().insertGraph({
  name: 'Odeon',
  screens: [{ seats: 120 }, { seats: 80 }]
});

// What the client gets, changes and sends back.
const body = JSON.parse(
  JSON.stringify(await Cinema.query().findById(cinema.id).withGraphFetched('screens'))
);
const small = body.screens.find((screen) => screen.seats === 80);
small.seats = 90;

// Only updates that screen.
await Cinema.query().upsertGraph(body);
```

<!-- doc-test: run
if (typeof cinema !== 'undefined') {
  const screens = await Cinema.relatedQuery('screens').for(cinema.id).orderBy('seats');
  const seats = screens.map((screen) => screen.seats);
  if (body.id !== toText(cinema.id) || body.id.length !== 36 || seats.join() !== '90,120') {
    throw new Error(`unexpected cinema: ${JSON.stringify([body, screens])}`);
  }
}
-->

`findById()` and `where()` don't go through `$parseJson()`, so convert an id that comes as text: `Cinema.query().findById(toBinary(req.params.id))`.
