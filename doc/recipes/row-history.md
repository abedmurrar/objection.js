# Row history on MariaDB

<!-- doc-test: only-page mariadb -->

A system-versioned table keeps every old version of its rows. MariaDB writes them itself, on each update and delete, so a query can read a row as it was last week, or list all of its versions. MySQL, PostgreSQL and SQLite don't have it: on MySQL, `for system_time` is a syntax error. The examples use the [example schema](/guide/example-schema.md).

## Turning it on

In a migration:

```js
await knex.raw('alter table ?? add system versioning', ['reviews']);
await knex.raw('alter table ?? add system versioning', ['movie_actors']);
```

The table gets two hidden columns, `row_start` and `row_end`, which `select *` leaves out. Rows that exist already start their history at the `alter`.

Then some changes to read back. A review gets a new score, another one is deleted, and the cast changes:

<!-- doc-test: run
// The history is in microseconds and a Date in milliseconds: keep the
// changes apart from the moment the example reads.
await new Promise((resolve) => setTimeout(resolve, 20));
-->

```js
const lastWeek = new Date();
```

<!-- doc-test: run
await new Promise((resolve) => setTimeout(resolve, 20));
-->

```js
await Review.query().findById(1).patch({ score: 3 });
await Review.query().deleteById(2);

await Movie.relatedQuery('actors').for(1).unrelate().where('people.id', 3);
await Movie.relatedQuery('actors').for(1).relate({ id: 5, characterName: 'Mara' });
```

## A row as it was

`for system_time as of` goes after the table name, so the query reads it from a raw `from()`. The query still refers to the table by its name, so `findById()` and `where()` work as before:

```js
const asOf = (table, at) => raw('?? for system_time as of timestamp ?', [table, at]);

const now = await Review.query().findById(1);
const then = await Review.query().from(asOf('reviews', lastWeek)).findById(1);

console.log(now.score, then.score); // 3 9
```

<!-- doc-test: run
const assert = require('node:assert/strict');
assert.equal(now.score, 3);
assert.equal(then.score, 9);
assert.equal(await Review.query().findById(2), undefined);
assert.equal((await Review.query().from(asOf('reviews', lastWeek)).findById(2)).score, 7);
-->

The deleted review is there too: `findById(2)` finds nothing now, and the review with its score of 7 as of last week.

## All the versions of a row

`for system_time all` reads every version. Select `row_start` and `row_end` by name to see when each one was current:

```js
const versions = await Review.query()
  .from(raw('?? for system_time all', ['reviews']))
  .where('id', 1)
  .select('score', 'row_start', 'row_end')
  .orderBy('row_start');

console.log(versions.map((it) => it.score)); // [9, 3]
```

<!-- doc-test: run
assert.deepEqual(versions.map((it) => it.score), [9, 3]);
assert.ok(versions[0].row_end <= versions[1].row_start);
-->

The current version's `row_end` is the largest time the column holds: 2038-01-19 on MariaDB 10.6 and 11.4, 2106-02-07 on 13.1. Compare it with the next version's `row_start`, not with a date.

## A whole graph as it was

Relations load what they're related to now: a movie as of last week comes with today's reviews. A query builder that reads `asOf` from the [context](/api/query-builder/other-methods.md#context) adds `for system_time as of` to every query of the graph, since the context is shared with the queries that load the relations. It skips the tables that aren't versioned, where `for system_time` fails with "Table `movies` is not system-versioned":

```js
const { Model, QueryBuilder, raw } = require('objection');

class HistoryQueryBuilder extends QueryBuilder {
  constructor(...args) {
    super(...args);

    this.onBuild((builder) => {
      const at = builder.context().asOf;

      // Only finds: an update or a delete changes the rows as they are now.
      if (at && builder.isFind() && builder.modelClass().systemVersioned) {
        const table = builder.tableNameFor(builder.modelClass());
        const ref = builder.tableRefFor(builder.modelClass());

        builder.from(raw('?? for system_time as of timestamp ? as ??', [table, at, ref]));
      }
    });
  }
}

class BaseModel extends Model {
  static QueryBuilder = HistoryQueryBuilder;
}

class Review extends BaseModel {
  static tableName = 'reviews';
  static systemVersioned = true;
}

class Person extends BaseModel {
  static tableName = 'people';
}

class Movie extends BaseModel {
  static tableName = 'movies';

  static relationMappings = () => ({
    reviews: {
      relation: Model.HasManyRelation,
      modelClass: Review,
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
    actors: {
      relation: Model.ManyToManyRelation,
      modelClass: Person,
      join: {
        from: 'movies.id',
        through: { from: 'movie_actors.movieId', to: 'movie_actors.personId' },
        to: 'people.id',
      },
    },
  });
}
```

Every model extends `BaseModel`, so that the models of their relations use the builder too, and the versioned ones say so.

```js
const movie = await Movie.query()
  .context({ asOf: lastWeek })
  .findById(1)
  .withGraphFetched('reviews');

console.log(movie.reviews.map((it) => it.score)); // [9, 7]
```

<!-- doc-test: run
assert.deepEqual(movie.reviews.map((it) => it.score).sort((a, b) => b - a), [9, 7]);
const joined = await Movie.query().context({ asOf: lastWeek }).findById(1).withGraphJoined('reviews');
assert.deepEqual(joined.reviews.map((it) => it.score).sort((a, b) => b - a), [9, 7]);
-->

`withGraphJoined()` works the same way, and so does `relatedQuery()`.

### Many-to-many relations

A many-to-many relation, and a has-one-through relation, read their join table as it is now: objection joins it by name, so the builder can't change it. As of last week, the movie's actors are the ones in the cast now, if they existed then:

```js
const cast = await Movie.relatedQuery('actors').for(1).context({ asOf: lastWeek });

console.log(cast.map((it) => it.name)); // ['Sam Reed', 'Nina Cole']
```

<!-- doc-test: run
assert.deepEqual(cast.map((it) => it.name).sort(), ['Nina Cole', 'Sam Reed']);
-->

For the cast as it was, read the join table as of the same time, with a model for it:

```js
class MovieActor extends BaseModel {
  static tableName = 'movie_actors';
  static idColumn = ['movieId', 'personId'];
  static systemVersioned = true;
}

const castThen = await Person.query()
  .context({ asOf: lastWeek })
  .whereIn('id', MovieActor.query().context({ asOf: lastWeek }).where('movieId', 1).select('personId'));

console.log(castThen.map((it) => it.name)); // ['Sam Reed', 'Lia Park']
```

<!-- doc-test: run
assert.deepEqual(castThen.map((it) => it.name).sort(), ['Lia Park', 'Sam Reed']);
-->

## Time zones

The history is in the server's time zone, and a `Date` has to reach the server as the same moment. With a server in UTC and an app at +02:00, `as of` a `Date` read the row 2 hours later than asked, so it found today's version, with both drivers' defaults:

- **mysql2** writes a `Date` in the app's time zone. Set `timezone: 'Z'` in the connection for a server in UTC.
- **knex's `mariadb` client** always writes a `Date` in the app's time zone, and its `timezone` option sets the session's `time_zone` instead. `timezone: 'auto'` makes them agree, as long as the server has its time zone tables for a name like `Europe/Paris`. `timezone: 'Z'` doesn't.

Running Node with `TZ=UTC` on a server in UTC works with both. A `Date` that the app writes to a column and reads back looks right in every case. The difference shows when it's compared with a time the server set, like `row_start`.

## Before you use it

- **Changing the table.** An `alter table` of a versioned table fails with "Not allowed for system-versioned table" until the session allows it. In the migration, before `alterTable()`:

  <!-- doc-test: skip: a migration -->

  ```js
  await knex.raw('set session system_versioning_alter_history = keep');
  ```

- **`truncate` fails**: "System-versioned tables do not support TRUNCATE TABLE". A test that empties its tables with `truncate` needs `delete` for these.
- **A delete keeps the row** in the history. To remove old versions for good, `delete history from reviews before system_time '2026-01-01'`. MariaDB can also keep the history in partitions by time, which are cheap to drop.
- **The table keeps growing** with each update. Version the tables whose history you need, not every table.
- **Writes ignore `asOf`**: the builder above changes only finds, so a `patch()` in a query with the context changes the rows as they are now.

## Related recipes

- [Soft deletes](/recipes/soft-deletes.md): hide deleted rows, on every database
- [Custom query builder](/recipes/custom-query-builder.md)
