# Find Methods

## findById()

```js
queryBuilder = queryBuilder.findById(id);
```

Finds a single item by id.

##### Arguments

| Argument | Type                       | Description     |
| -------- | -------------------------- | --------------- |
| id       | any&nbsp;&#124;&nbsp;any[] | The identifier. `undefined` or `null`, or a composite id with an `undefined` or `null` part, throws. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const person = await Person.query().findById(1);
```

Composite key:

```js
class MovieActor extends Model {
  static tableName = 'movie_actors';
  static idColumn = ['movieId', 'personId'];
}

const actor = await MovieActor.query().findById([1, 2]);
```

An id that is `undefined` or `null` throws "undefined was passed to findById" or "null was passed to findById" when the query runs, and no query is sent. The id is the only condition, so without it the query would find every row, and `id = NULL` matches no row: an id that a request left out would resolve to `undefined` without a word. `null` throws since 5.15.0. `deleteById()`, `patchAndFetchById()` and `updateAndFetchById()` do the same.

```js
// Throws "null was passed to findById" when the body has `"id": null`.
const person = await Person.query().findById(req.body.id);
```

A `null` in the list of [findByIds()](#findbyids) is left out, as it can't match a row.

`findById` can be used together with `patch`, `delete` and any other query method. All it does is adds the needed `where` clauses to the query.

```js
await Person.query()
  .findById(someId)
  .patch({ name: 'Ada Brook' });
```

The other `where` clauses of the query can't widen the id condition, not even `orWhere`: they are wrapped in parentheses when they need to be. See [Breaking changes](/fork/breaking-changes.md#orwhere-no-longer-escapes-the-conditions-objection-adds).

```js
// where "people"."id" = 1 and ("name" = 'Ada Brook' or "mentorId" = 2)
await Person.query()
  .findById(1)
  .where('name', 'Ada Brook')
  .orWhere('mentorId', 2);
```

## findByIds()

```js
queryBuilder = queryBuilder.findByIds(ids);
```

Finds a list of items. The order of the returned items is not guaranteed to be the same as the order of the inputs. Like [findById](#findbyid), its id condition can't be widened by `orWhere`.

##### Arguments

| Argument | Type  | Description            |
| -------- | ----- | ---------------------- |
| ids      | any[] | A List of identifiers. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const [person1, person2] = await Person.query().findByIds([1, 2]);
```

Composite key:

```js
const [actor1, actor2] = await MovieActor.query().findByIds([
  [1, 2],
  [1, 3]
]);
```

## findOne()

```js
queryBuilder = queryBuilder.findOne(...whereArgs);
```

Shorthand for `where(...whereArgs).first()`.

NOTE: [`.first()`](/api/query-builder/other-methods.md#first) doesn't add `limit 1` to the query by default. You can override the [Model.useLimitInFirst](/api/model/static-properties.html#static-uselimitinfirst) property to change this behaviour.

##### Arguments

| Argument  | Type   | Description                                                                      |
| --------- | ------ | -------------------------------------------------------------------------------- |
| whereArgs | ...any | Anything the [where](/api/query-builder/find-methods.html#where) method accepts. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const person = await Person.query().findOne({
  name: 'Lia Park',
  birthDate: '1992-11-05'
});
```

```js
const person = await Person.query().findOne('birthDate', '>', '1990-01-01');
```

```js
const person = await Person.query().findOne(raw('random() < 0.5'));
```

## alias()

```js
queryBuilder = queryBuilder.alias(alias);
```

Give an alias for the table to be used in the query.

##### Arguments

| Argument | Type   | Description                |
| -------- | ------ | -------------------------- |
| alias    | string | Table alias for the query. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
await Person.query()
  .alias('p')
  .where('p.id', 1)
  .join('people as mentor', 'mentor.id', 'p.mentorId');
```

## aliasFor()

```js
queryBuilder = queryBuilder.aliasFor(tableNameOrModelClass, alias);
```

Give an alias for any table in the query.

##### Arguments

| Argument              | Type                               | Description                        |
| --------------------- | ---------------------------------- | ---------------------------------- |
| tableNameOrModelClass | string&nbsp;&#124;&nbsp;ModelClass | The table or model class to alias. |
| alias                 | string                             | The alias.                         |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

::: code-group

```js [String]
// This query uses joinRelated to join a many-to-many relation which also joins
// the join table `movie_actors`. We specify that the `movie_actors` table
// should be called `ma` instead of the default `actedIn_join`.
await Person.query()
  .aliasFor('movie_actors', 'ma')
  .joinRelated('actedIn')
  .where('ma.billingOrder', 1);
```

```js [Object]
// This query uses joinRelated to join a many-to-many relation which also joins
// the join table `movie_actors`. We specify that the `movie_actors` table
// should be called `ma` instead of the default `actedIn_join`.
await Person.query()
  .aliasFor('movie_actors', 'ma')
  .joinRelated({ actedIn: true })
  .where('ma.billingOrder', 1);
```

:::

Model class can be used instead of table name

```js
await Person.query()
  .aliasFor(Person, 'p')
  .where('p.name', 'Ada Brook');
```

## select()

See [knex documentation](https://knexjs.org/guide/query-builder.html#select)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## forUpdate()

```js
queryBuilder = queryBuilder.forUpdate(...tableNames);
```

See [knex documentation](https://knexjs.org/guide/query-builder.html#forupdate)

The tables to lock can be given as names, model classes or an array of them: `forUpdate('movies')` is `for update of "movies"` on PostgreSQL. The same goes for [forShare()](#forshare), [forNoKeyUpdate()](#fornokeyupdate) and [forKeyShare()](#forkeyshare).

With a join, the query locks the rows of every table without them. knex 3.3 leaves the tables out on MySQL, and objection writes them there since 5.22.0. MariaDB can't lock only some of the tables, so they're left out there:

```js
await Movie.query(trx).joinRelated('director').where('director.name', 'Ada Reyes').forUpdate('movies');
// MySQL: ... for update of `movies`
// MariaDB: ... for update
```

Use it in a transaction, to read a row and then decide what to write. See [locking the row](/recipes/locking-and-concurrent-updates.md#locking-the-row).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## forShare()

See [knex documentation](https://knexjs.org/guide/query-builder.html#forshare)

On MySQL and MariaDB, knex writes `lock in share mode`. With [skipLocked()](#skiplocked), [noWait()](#nowait) or the tables to lock, MySQL needs `for share` instead, and since 5.13.1 the query compiles to it there (with tables since 5.22.0). MariaDB has no `for share` and keeps `lock in share mode`:

```js
await Movie.query().forShare().skipLocked();
// MySQL 8: select `movies`.* from `movies` for share skip locked
// MariaDB: select `movies`.* from `movies` lock in share mode skip locked
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## forNoKeyUpdate()

See [knex documentation](https://knexjs.org/guide/query-builder.html#fornokeyupdate)

Only PostgreSQL has this lock. On MySQL and MariaDB, knex 3.3 throws `this[this.single.lock] is not a function` when the query is built. SQLite has no row locks and leaves it out. Use [forUpdate()](#forupdate) or [forShare()](#forshare) there.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## forKeyShare()

See [knex documentation](https://knexjs.org/guide/query-builder.html#forkeyshare)

Only PostgreSQL has this lock. On MySQL and MariaDB, knex 3.3 throws `this[this.single.lock] is not a function` when the query is built. SQLite has no row locks and leaves it out. Use [forUpdate()](#forupdate) or [forShare()](#forshare) there.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## skipLocked()

See [knex documentation](https://knexjs.org/guide/query-builder.html#skiplocked)

For workers that share a table of jobs. See [a queue of jobs](/recipes/locking-and-concurrent-updates.md#a-queue-of-jobs).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## noWait()

See [knex documentation](https://knexjs.org/guide/query-builder.html#nowait)

Fails right away when another transaction has locked the row. See [locking the row](/recipes/locking-and-concurrent-updates.md#locking-the-row).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## forceIndex()

```js
queryBuilder.forceIndex(...indexes);
queryBuilder.useIndex(...indexes);
queryBuilder.ignoreIndex(...indexes);
```

MySQL and MariaDB index hints. They're written after the table and its alias, and the query keeps its `` `movies`.* `` select, so a join doesn't overwrite the model's `id` with the joined one. `from(raw('movies force index (idx)'))` loses that select.

They work in selects, updates and patches, and in the root query of `withGraphFetched()`, not in the queries it runs for the relations. MySQL takes no index hints in single-table deletes, so a delete or an insert with one throws. On other databases they throw too: PostgreSQL has no index hints. The names are escaped as identifiers, and a name the table doesn't have is an error from the database.

```js
// select `movies`.* from `movies` force index (`idx_year`) where `releaseYear` > 2000
await Movie.query().forceIndex('idx_year').where('releaseYear', '>', 2000);

// select `m`.* from `movies` as `m` use index (`idx_year`, `PRIMARY`) inner join ...
await Movie.query().alias('m').useIndex('idx_year', 'PRIMARY').joinRelated('reviews');

// update `movies` ignore index (`idx_year`) set ...
await Movie.query().ignoreIndex(['idx_year']).patch({ title: 'x' }).where('id', 1);
```

On MySQL 8.0.20 and later, and MariaDB 12, optimizer hints in [hintComment()](#hintcomment) like `INDEX(movies idx_year)` do the same in selects.

##### Arguments

| Argument | Type                     | Description                                     |
| -------- | ------------------------ | ----------------------------------------------- |
| indexes  | string \| string[]       | The names of the indexes, as strings or a list. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## as()

See [knex documentation](https://knexjs.org/guide/query-builder.html#as)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## columns()

See [knex documentation](https://knexjs.org/guide/query-builder.html#column)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## column()

See [knex documentation](https://knexjs.org/guide/query-builder.html#column)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## from()

See [knex documentation](https://knexjs.org/guide/query-builder.html#from)

The table can also be a model class, or an object like `{ p: Person }` that gives the model's table an alias. See [Joins and model classes](/fork/joins.md#model-classes-in-place-of-table-names).

Give a subquery the name of the model's table, so that the other methods find its columns:

```js
const recentOrLong = Movie.query()
  .where('releaseYear', '>=', 2020)
  .union(Movie.query().where('runtimeMinutes', '>=', 150));

await Movie.query().from(recentOrLong.as('movies')).joinRelated('studio').select('movies.*');
```

Without a `select()`, such a query with a join has the columns of all its tables. The model's own ones win when two have the same name, like `id` (since 5.27.1). Raw SQL needs its name for that, like `from(raw('...').as('movies'))`.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## fromRaw()

See [knex documentation](https://knexjs.org/guide/query-builder.html#fromraw)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## updateFrom()

See [knex documentation](https://knexjs.org/guide/query-builder.html#updatefrom)

Only works on postgres, where knex has it. On MySQL, MariaDB and SQLite it throws `updateFrom() can't be used with mysql: knex doesn't have it for that database.` when the query is built. A join in the update works on every database: `patch().join()` compiles to `update ... inner join ... set ...` on MySQL, and to a `where id in (select ...)` subquery on the others. See [knex methods](/fork/knex.md#new-methods) for an example.

```js
await Movie.query()
  .patch({ studioId: 1 })
  .join('studios', 'studios.id', 'movies.studioId')
  .where('studios.country', 'USA');
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## into()

See [knex documentation](https://knexjs.org/guide/query-builder.html)

Takes a table name or a model class, like [from](/api/query-builder/find-methods.html#from).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## with()

See [knex documentation](https://knexjs.org/guide/query-builder.html#with)

`from()` can read the rows by their name. Give them the name of the model's table, so that the other methods find its columns:

```js
await Movie.query()
  .with('recent', Movie.query().where('releaseYear', '>=', 2020))
  .from('recent as movies')
  .withGraphFetched('director.directedMovies');
```

The relations read their own tables, so `directedMovies` has the older movies too. Before 5.28.0, a relation that led back to the same model failed with `withGraphFetched()`, and was joined with the rows of the `with()` by `joinRelated()`.

An update or a delete can choose its rows with a `with()` too. MariaDB allows that since version 12.3, and older ones reject it with a syntax error:

```js
await Movie.query()
  .with('unrated', Movie.query().select('id').whereNotExists(Movie.relatedQuery('reviews')))
  .whereIn('id', (query) => query.select('id').from('unrated'))
  .delete();
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## withMaterialized()

See [knex documentation](https://knexjs.org/guide/query-builder.html#withmaterialized)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## withNotMaterialized()

See [knex documentation](https://knexjs.org/guide/query-builder.html#withnotmaterialized)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## withRecursive()

See [knex documentation](https://knexjs.org/guide/query-builder.html#withrecursive)

Finds the rows of a tree, like everyone below a manager. See [trees and hierarchies](/recipes/trees-and-hierarchies.md).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## withWrapped()

The same as [with](/api/query-builder/find-methods.html#with).

## withSchema()

See [knex documentation](https://knexjs.org/guide/query-builder.html#withschema)

The queries that the query starts, like those of `withGraphFetched()` and `insertGraph()`, use the schema too:

```js
await Person.query().withSchema('archive').withGraphFetched('movies');
```

The last call sets the schema. In the [modifier](/recipes/modifiers.html) of a relation, `withSchema()` sets the schema of that relation and of the relations under it. Before 5.21.0, the first call won, and the schema of a relation reached the other relations.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## table()

See [knex documentation](https://knexjs.org/guide/query-builder.html)

Takes a table name or a model class, like [from](/api/query-builder/find-methods.html#from).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## distinct()

See [knex documentation](https://knexjs.org/guide/query-builder.html#distinct)


Without columns, `distinct()` makes the selected rows distinct, like `Person.query().select('name').distinct()`, which is `select distinct "name" from "people"`. A query that selects nothing else selects all the columns of its table, as `select distinct "people".* from "people"`.
##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## distinctOn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#distincton)

PostgreSQL only. The columns choose which rows to keep, the first one of each value in the order of the query, and aren't selected: without a `select()`, the query still selects all columns of the table.

```js
// The newest movie of each studio, with its actors.
const movies = await Movie.query()
  .distinctOn('studioId')
  .orderBy(['studioId', { column: 'releaseYear', order: 'desc' }])
  .withGraphFetched('actors');
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## where()

See [knex documentation](https://knexjs.org/guide/query-builder.html#where)

The column can be a subquery, like the number of reviews of each movie. The same goes for `andWhere()`, `orWhere()`, `whereNot()` and the other forms, and for [having()](#having):

```js
// select "movies".* from "movies"
// where (select count(*) from "reviews" where "reviews"."movieId" = "movies"."id") >= 2
const movies = await Movie.query().where(Movie.relatedQuery('reviews').count(), '>=', 2);
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## none()

```js
queryBuilder = queryBuilder.none();
```

Makes the query match no rows by adding `where (1 = 0)`. Useful in modifiers when there is nothing to match:

```js
function forStudios(query, studioIds) {
  if (studioIds.length === 0) {
    return query.none();
  }

  query.whereIn('studioId', studioIds);
}
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## andWhere()

See [knex documentation](https://knexjs.org/guide/query-builder.html#where)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhere()

See [knex documentation](https://knexjs.org/guide/query-builder.html#where)

The conditions objection adds itself, like the owner condition of `$relatedQuery()` or the id condition of `deleteById()`, are kept apart from yours with parentheses, so an `orWhere()` can't match rows outside them. See [Breaking changes](/fork/breaking-changes.md#orwhere-no-longer-escapes-the-conditions-objection-adds).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereNot()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenot)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereNot()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenot)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## andWhereNot()

The same as [whereNot](/api/query-builder/find-methods.html#wherenot).

## whereRaw()

See [knex documentation](https://knexjs.org/guide/query-builder.html#whereraw)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereWrapped()

See [knex documentation](https://knexjs.org/guide/query-builder.html#where)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## havingWrapped()

See [knex documentation](https://knexjs.org/guide/query-builder.html#having)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereRaw()

See [knex documentation](https://knexjs.org/guide/query-builder.html#whereraw)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## andWhereRaw()

The same as [whereRaw](/api/query-builder/find-methods.html#whereraw).

## whereExists()

See [knex documentation](https://knexjs.org/guide/query-builder.html#whereexists)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereExists()

See [knex documentation](https://knexjs.org/guide/query-builder.html#whereexists)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereNotExists()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenotexists)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereNotExists()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenotexists)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereIn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherein)

The column can be an expression with bindings, like `whereIn(fn.lower(ref('name')), names)`. The same goes for `orWhereIn()`, `whereNotIn()` and `orWhereNotIn()`. See [Joins and model classes](/fork/joins.md#raw-columns-in-wherein).

The subquery can have a `limit()` on every database, like `whereIn('directorId', Person.query().select('id').orderBy('id').limit(10))`. See [A limit in an `in` subquery](/fork/mysql.md#a-limit-in-an-in-subquery) for the SQL on MySQL.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereIn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherein)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereNotIn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenotin)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereNotIn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenotin)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereNull()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenull)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereNull()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenull)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereNotNull()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenotnull)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereNotNull()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenotnull)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereBetween()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherebetween)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereNotBetween()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenotbetween)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereBetween()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherebetween)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereNotBetween()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherenotbetween)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## andWhereBetween()

The same as [whereBetween](/api/query-builder/find-methods.html#wherebetween).

## andWhereNotBetween()

The same as [whereNotBetween](/api/query-builder/find-methods.html#wherenotbetween).

## whereColumn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#where)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## andWhereColumn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#where)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereColumn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#where)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereNotColumn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#where)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## andWhereNotColumn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#where)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereNotColumn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#where)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereLike()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherelike)

A case-sensitive LIKE. On MySQL and MariaDB, objection writes it with `collate utf8mb4_bin`, which works with a utf8mb4 connection, where knex's `COLLATE utf8_bin` fails. See [whereLike() on MySQL and MariaDB](/fork/knex.md#wherelike-on-mysql-and-mariadb). On SQLite, where `LIKE` ignores the case of ASCII letters, objection writes a `GLOB` with the pattern turned into a GLOB pattern. See [whereLike() on SQLite](/fork/knex.md#wherelike-on-sqlite).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## andWhereLike()

The same as [whereLike](/api/query-builder/find-methods.html#wherelike).

## orWhereLike()

See [whereLike](/api/query-builder/find-methods.html#wherelike)

## whereILike()

See [knex documentation](https://knexjs.org/guide/query-builder.html#whereilike)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## andWhereILike()

The same as [whereILike](/api/query-builder/find-methods.html#whereilike).

## orWhereILike()

See [whereILike](/api/query-builder/find-methods.html#whereilike)

## groupBy()

See [knex documentation](https://knexjs.org/guide/query-builder.html#groupby)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## groupByRaw()

See [knex documentation](https://knexjs.org/guide/query-builder.html#groupbyraw)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orderBy()

See [knex documentation](https://knexjs.org/guide/query-builder.html#orderby)

The array form takes [ref](/api/objection/#ref) and [raw](/api/objection/#raw) too, alone or as the `column` of an object:

```js
await Person.query().orderBy([ref('name'), { column: ref('birthDate'), order: 'desc' }]);
```

An object needs a `column`: `orderBy([{ name: 'desc' }])` throws. knex leaves such an item out without an error, so the rows came in any order.

The third argument, or the `nulls` of an object, puts the nulls first or last, on every database:

```js
await Person.query().orderBy('birthDate', 'desc', 'last');
// postgres: order by "birthDate" desc nulls last
// MySQL, MariaDB, SQLite: order by (case when `birthDate` is null then 0 else 1 end) desc, `birthDate` desc
```

See [nulls first and last](/fork/knex.md#nulls-first-and-last) for what knex compiles there instead.

`nulls` is `'first'` or `'last'`, and anything else throws when `orderBy()` is called. knex writes it into the SQL as it is on postgres, so a value from a request has to be checked first, like a column name:

```js
const nulls = req.query.nulls === 'first' ? 'first' : 'last';
await Person.query().orderBy('birthDate', 'desc', nulls);
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orderByRaw()

See [knex documentation](https://knexjs.org/guide/query-builder.html#orderbyraw)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## union()

See [knex documentation](https://knexjs.org/guide/query-builder.html#union)

The `where`, `groupBy()` and `having()` of the query belong to its first query, and `orderBy()`, `limit()` and `offset()` to the whole result. The query of each union is written as it is:

```js
const rows = await Review.query()
  .select('movieId', fn.count().as('reviews'))
  .groupBy('movieId')
  .unionAll(Review.query().select(raw('0'), fn.count()))
  .orderBy('movieId')
  .castTo(Object);
// select movieId, count(*) as reviews from reviews group by movieId
// union all select 0, count(*) from reviews order by movieId asc
```

knex writes `group by` and `having` after the unions, where they group the last query instead (knex#913, knex#1630). Since 5.14, objection writes them with the first query, on MySQL, MariaDB, PostgreSQL and SQLite. The same goes for `unionAll()`, `intersect()` and `except()`.

With `withGraphFetched()`, each query has to select the keys of the relations, see [Common issues](/recipes/common-issues.md#a-union-fails-with-withgraphfetched).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## unionAll()

See [knex documentation](https://knexjs.org/guide/query-builder.html#unionall)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## intersect()

See [knex documentation](https://knexjs.org/guide/query-builder.html#intersect)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## except()

See [knex documentation](https://knexjs.org/guide/query-builder.html#except)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## having()

See [knex documentation](https://knexjs.org/guide/query-builder.html#having)

Since 5.24.0, it takes the forms of [where()](/api/query-builder/find-methods.md#where) that knex's `having()` doesn't have: a column and a value, an object, and `having()` conditions in a callback. `orHaving()` and `andHaving()` take them too.

```js
await Review.query()
  .select('movieId')
  .groupBy('movieId')
  .having((group) => group.having(fn.count(), 1).orHaving(fn.avg(ref('score')), '>=', 8));
```

Before, a `having()` in a callback was left out of the query without an error, as in knex.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## havingRaw()

See [knex documentation](https://knexjs.org/guide/query-builder.html#havingraw)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orHaving()

See [knex documentation](https://knexjs.org/guide/query-builder.html#having)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orHavingRaw()

See [knex documentation](https://knexjs.org/guide/query-builder.html#havingraw)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## havingIn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#havingin)

An empty list is a condition of `HAVING` like the others: `havingIn(column, [])` matches no group and `havingNotIn(column, [])` every group. knex writes it in `WHERE`, see [empty havingIn() lists](/fork/knex.md#empty-havingin-lists).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orHavingIn()

See [havingIn](/api/query-builder/find-methods.html#havingin). Adds the condition with `or`. In objection 3.1.5 it was added with `and`. See [knex methods](/fork/knex.md#new-methods).

## havingNotIn()

See [knex documentation](https://knexjs.org/guide/query-builder.html#havingnotin)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orHavingNotIn()

See [havingNotIn](/api/query-builder/find-methods.html#havingnotin).

## havingNull()

See [knex documentation](https://knexjs.org/guide/query-builder.html#havingnull)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orHavingNull()

See [havingNull](/api/query-builder/find-methods.html#havingnull).

## havingNotNull()

See [knex documentation](https://knexjs.org/guide/query-builder.html#havingnotnull)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orHavingNotNull()

See [havingNotNull](/api/query-builder/find-methods.html#havingnotnull).

## havingExists()

See [knex documentation](https://knexjs.org/guide/query-builder.html#havingexists)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orHavingExists()

See [havingExists](/api/query-builder/find-methods.html#havingexists).

## havingNotExists()

See [knex documentation](https://knexjs.org/guide/query-builder.html#havingnotexists)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orHavingNotExists()

See [havingNotExists](/api/query-builder/find-methods.html#havingnotexists).

## havingBetween()

See [knex documentation](https://knexjs.org/guide/query-builder.html#havingbetween)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orHavingBetween()

See [havingBetween](/api/query-builder/find-methods.html#havingbetween). Adds the condition with `or`. In objection 3.1.5 it was added with `and`. See [knex methods](/fork/knex.md#new-methods).

## havingNotBetween()

See [knex documentation](https://knexjs.org/guide/query-builder.html#havingnotbetween)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orHavingNotBetween()

See [havingNotBetween](/api/query-builder/find-methods.html#havingnotbetween). Adds the condition with `or`. In objection 3.1.5 it was added with `and`. See [knex methods](/fork/knex.md#new-methods).

## andHaving()

The same as [having](/api/query-builder/find-methods.html#having). There are also `andHavingIn()`, `andHavingNotIn()`, `andHavingNull()`, `andHavingNotNull()`, `andHavingExists()`, `andHavingNotExists()`, `andHavingBetween()` and `andHavingNotBetween()`, which are the same as the methods without `and`. See [knex methods](/fork/knex.md#new-methods).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## clearGroup()

Removes the `groupBy` and `groupByRaw` calls of the query.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## clearHaving()

Removes the `having` calls of the query, including `havingIn`, `orHaving` and the others.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## comment()

```js
queryBuilder = queryBuilder.comment('monthly report');
```

Adds an SQL comment before the query: `/* monthly report */ select ...`. See [knex documentation](https://knexjs.org/guide/query-builder.html#comment) and [knex methods](/fork/knex.md#new-methods).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## hintComment()

```js
queryBuilder = queryBuilder.hintComment(['NO_ICP(people)']);
```

Adds optimizer hints to the query: `select /*+ NO_ICP(people) */ ...`. MySQL and Oracle use the hints. Other databases read them as plain comments. Takes a string or an array of strings. See [knex documentation](https://knexjs.org/guide/query-builder.html#hintcomment) and [knex methods](/fork/knex.md#new-methods).

knex 3.3 writes the hints only in selects ([knex#6640](https://github.com/knex/knex/issues/6640)). The fork adds them to updates, patches, deletes and inserts too, right after the first keyword, where MySQL reads them:

```js
// update /*+ SET_VAR(foreign_key_checks=OFF) */ `movies` set ...
await Movie.query().hintComment('SET_VAR(foreign_key_checks=OFF)').patch({ studioId: 9 }).where('id', 1);

// delete /*+ NO_ICP(movies) */ from `movies` where ...
await Movie.query().hintComment('NO_ICP(movies)').delete().where('releaseYear', '<', 1950);
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## offset()

See [knex documentation](https://knexjs.org/guide/query-builder.html#offset)

An offset that isn't a number, like `'abc'` or the `{}` of a JSON body, or that is negative throws. knex would leave it out of the query. A `raw()` or a query as the offset works, as in knex. A string that starts with digits, like the `'20'` of a query string, is read as the number.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## limit()

See [knex documentation](https://knexjs.org/guide/query-builder.html#limit)

A limit that isn't a number, like `'abc'`, or that is negative throws "limit(): the limit must be a non-negative integer, got abc.". knex would leave it out of the query, which would then read every row. A string that starts with digits, like the `'20'` of a query string, is read as the number.

In the query of a relation with many owners, like a modifier of `withGraphFetched()`, `limit()` limits the rows of all owners together. Use [limitPerParent()](#limitperparent) for the first rows of each owner.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## limitPerParent()

```js
queryBuilder = queryBuilder.limitPerParent(limit);
```

::: code-group

```js [String]
// The two latest movies of each director.
const people = await Person.query()
  .withGraphFetched('directedMovies(latest)')
  .modifiers({
    latest: (query) => query.orderBy('releaseYear', 'desc').limitPerParent(2),
  });

// The latest review of each movie.
const reviews = await Movie.relatedQuery('reviews')
  .for([1, 2, 3])
  .orderBy('createdAt', 'desc')
  .limitPerParent(1);
```

```js [Object]
// The two latest movies of each director.
const people = await Person.query()
  .withGraphFetched({ directedMovies: { $modify: 'latest' } })
  .modifiers({
    latest: (query) => query.orderBy('releaseYear', 'desc').limitPerParent(2),
  });

// The latest review of each movie.
const reviews = await Movie.relatedQuery('reviews')
  .for([1, 2, 3])
  .orderBy('createdAt', 'desc')
  .limitPerParent(1);
```

```js [Function]
// The two latest movies of each director.
const latestTwo = (query) => query.orderBy('releaseYear', 'desc').limitPerParent(2);

const people = await Person.query().withGraphFetched({
  directedMovies: { $modify: latestTwo },
});

// The latest review of each movie.
const reviews = await Movie.relatedQuery('reviews')
  .for([1, 2, 3])
  .orderBy('createdAt', 'desc')
  .limitPerParent(1);
```

:::

Keeps the first `limit` related rows of each owner, in the order of the query, in a query of a relation: a modifier of [withGraphFetched()](/api/query-builder/eager-methods.html#withgraphfetched), [$relatedQuery()](/api/model/instance-methods.html#relatedquery) or [relatedQuery()](/api/model/static-methods.html#static-relatedquery) with `for()`. The database numbers the related rows of each owner with `row_number()` and returns only the first ones, so the other rows aren't sent or made into models. Loading the 3 largest of 500 items for each of 100 owners took 52 ms instead of 95 ms on MySQL 8.4, and 49 ms instead of 149 ms on Postgres, compared to loading all the items and keeping 3 of each.

The where clauses of the query count: the first rows are the first of the rows that they keep. Without `orderBy()`, which rows are first is up to the database. For a many-to-many relation, a related row that belongs to several owners counts for each of them. One that an owner has twice through the join table, like an actor with two parts in a movie, counts twice, except in a query with joins of its own. The query can order by the extra columns of the join table. Order by columns, not by the names of computed selections, which the numbering doesn't have. `count()`, `groupBy()` and `having()` work on the rows that are kept, and the rows of a `union()` are added to them. A join runs before the numbering: to only show columns of another table, [load it as a relation](/recipes/latest-rows-per-parent.md#with-columns-of-another-table) of the rows that are kept, which took 26 instead of 101 ms on MySQL for 10 owners with 5,000 rows each.

It throws in any other query, like a query of a model class or a modifier of `withGraphJoined()`, whose rows aren't one per model. A query that has both `withGraphJoined()` and `withGraphFetched()` joins all its relations, so it throws in a modifier of `withGraphFetched()` there too: load the relation with [fetchGraph()](/api/model/static-methods.html#static-fetchgraph) after the query then. It needs window functions: MySQL 8, MariaDB 10.2, SQLite 3.25 or Postgres.

##### Arguments

| Argument | Type   | Description                                                  |
| -------- | ------ | ------------------------------------------------------------ |
| limit    | number | The number of related rows of each owner, an integer from 0. |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## count()

See [knex documentation](https://knexjs.org/guide/query-builder.html#count)

Also see the [resultSize](/api/query-builder/other-methods.md#resultsize) method for a cleaner way to just get the number of rows a query would create.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## countDistinct()

See [knex documentation](https://knexjs.org/guide/query-builder.html#count)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## min()

See [knex documentation](https://knexjs.org/guide/query-builder.html#min)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## max()

See [knex documentation](https://knexjs.org/guide/query-builder.html#max)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## sum()

See [knex documentation](https://knexjs.org/guide/query-builder.html#sum)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## sumDistinct()

See [knex documentation](https://knexjs.org/guide/query-builder.html#sum)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## avg()

See [knex documentation](https://knexjs.org/guide/query-builder.html#avg)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## avgDistinct()

See [knex documentation](https://knexjs.org/guide/query-builder.html#avg)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## returning()

See [knex documentation](https://knexjs.org/guide/query-builder.html#returning)

MySQL has no `returning()`. knex leaves it out there with a warning, and the query returns what it would without it, like the number of updated rows. MariaDB with knex's `mariadb` client has it for inserts and deletes on 10.5 and newer, and for updates on 13 and newer, but not for updates and deletes with a join. See [`RETURNING` on MariaDB](/fork/mysql.md#returning-on-mariadb).

On SQLite, knex 3.3 leaves `returning()` out of deletes, and the delete returned the number of rows. Since 5.13.1, `delete().returning()` returns the deleted rows there, as on Postgres. It needs SQLite 3.35 or newer.

knex's options come after the columns, like `returning('*', { includeTriggerModifications: true })` for MSSQL. The columns can be a readonly array.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## columnInfo()

```js
const info = await Person.query().columnInfo();
// { id: { type: 'int', maxLength: null, nullable: false, defaultValue: null }, email: { ... } }

const email = await Person.query().columnInfo('email');
// { type: 'varchar', maxLength: 255, nullable: false, defaultValue: null }
```

See [knex documentation](https://knexjs.org/guide/query-builder.html#columninfo)

Returns the column info of the model's table, not this query builder. Calls made on the query builder before `columnInfo()` don't affect it, except `withSchema()` and `debug()`.

With a column name, it returns the info of that column, since 5.14: before, it returned every column. The name is the name in the database, without the model's [columnNameMappers](/api/model/static-properties.html#static-columnnamemappers). For a column the table doesn't have, knex returns every column, as it does without a name.

##### Return value

| Type               | Description                                                                     |
| ------------------ | ------------------------------------------------------------------------------- |
| knex query builder | A separate knex query. Await it to get an object keyed by the column names, or with a column name, the info of that column. |

## whereComposite()

```js
queryBuilder = queryBuilder.whereComposite(columns, operator, values);
```

[where](/api/query-builder/find-methods.html#where) for (possibly) composite keys.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
builder.whereComposite(['id', 'name'], '=', [1, 'Ada Brook']);
```

This method also works with a single column - value pair:

```js
builder.whereComposite('id', 1);
```

## whereInComposite()

```js
queryBuilder = queryBuilder.whereInComposite(columns, values);
```

[whereIn](/api/query-builder/find-methods.html#wherein) for (possibly) composite keys.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
builder.whereInComposite(
  ['a', 'b'],
  [
    [1, 2],
    [3, 4],
    [1, 4]
  ]
);
```

```js
builder.whereInComposite('a', [[1], [3], [1]]);
```

```js
builder.whereInComposite('a', [1, 3, 1]);
```

The values can have a [ref](/api/objection/#ref) or a [raw](/api/objection/#raw) in them:

```js
builder.whereInComposite(['a', 'b'], [[ref('c'), 1]]);
```

```js
builder.whereInComposite(['a', 'b'], SomeModel.query().select('a', 'b'));
```

## whereNotInComposite()

```js
queryBuilder = queryBuilder.whereNotInComposite(columns, values);
```

[whereNotIn](/api/query-builder/find-methods.html#wherenotin) for (possibly) composite keys. Takes the same arguments as [whereInComposite](/api/query-builder/find-methods.html#whereincomposite).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## jsonExtract()

See [knex documentation](https://knexjs.org/guide/query-builder.html#jsonextract)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## jsonSet()

See [knex documentation](https://knexjs.org/guide/query-builder.html#jsonset)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## jsonInsert()

See [knex documentation](https://knexjs.org/guide/query-builder.html#jsoninsert)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## jsonRemove()

See [knex documentation](https://knexjs.org/guide/query-builder.html#jsonremove)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## whereJsonObject()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherejsonobject)

```js
const movies = await Movie.query().whereJsonObject('metadata', { lang: 'fr', year: 2005 });
```

On PostgreSQL (with `jsonb`) and SQLite it finds the rows whose JSON is the same value: the same keys in any order, and arrays with the same items in the same order. On MySQL and MariaDB, knex compiles `json_contains()`, which also finds the objects that have more keys, like `{ "year": 2005, "lang": "fr", "studio": "x" }`; use [whereJsonSupersetOf](#wherejsonsupersetof) to say that on every database. knex compares the JSON as text on SQLite, where the same object with its keys in another order didn't match, so objection writes the comparison there. See [On SQLite](/api/types/#on-sqlite).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereJsonObject()

See [whereJsonObject](/api/query-builder/find-methods.html#wherejsonobject)

## andWhereJsonObject()

The same as [whereJsonObject](/api/query-builder/find-methods.html#wherejsonobject).

## whereNotJsonObject()

See [knex documentation](https://knexjs.org/guide/query-builder.html#wherejsonobject)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereNotJsonObject()

See [whereNotJsonObject](/api/query-builder/find-methods.html#wherenotjsonobject)

## andWhereNotJsonObject()

The same as [whereNotJsonObject](/api/query-builder/find-methods.html#wherenotjsonobject).

## whereJsonPath()

```js
queryBuilder = queryBuilder.whereJsonPath(column, path, operator, value);
```

Compares the value at a JSON path, like `$.address.city`, see [knex documentation](https://knexjs.org/guide/query-builder.html#wherejsonpath).

With `null`, `=` and `is` find the rows that have no value at the path or a JSON `null` there, and `!=`, `<>` and `is not` find the others, on PostgreSQL, MySQL, MariaDB and SQLite. [whereJsonPathExists()](#wherejsonpathexists) tells a JSON `null` from no value.

```js
// The movies whose studio has no city, or isn't known.
const movies = await Movie.query().whereJsonPath('data', '$.studio.city', '=', null);
```

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereJsonPath()

See [whereJsonPath](/api/query-builder/find-methods.html#wherejsonpath)

## andWhereJsonPath()

The same as [whereJsonPath](/api/query-builder/find-methods.html#wherejsonpath).

## whereJsonSupersetOf()

```js
queryBuilder = queryBuilder.whereJsonSupersetOf(
  fieldExpression,
  jsonObjectOrFieldExpression
);
```

Where left hand json field reference is a superset of the right hand json value or reference.

Since 5.24.0, a [ref](/api/objection/#ref) works as either argument, here and in the other `whereJson*` methods (on SQLite, as the first one only). `Movie.ref('metadata:genres')` is the field of the table, or of its alias in the query.

Works on postgres (`@>`), MySQL (`JSON_CONTAINS()`) and [SQLite](/api/types/#on-sqlite), where the right side is a JSON value, and throws on other databases. Like on postgres, an object is only contained in an object on MySQL too: `whereJsonSupersetOf('arrayColumn', { a: 1 })` doesn't find `[{ "a": 1 }]`. Below the top level MySQL's rules apply, which also find objects inside arrays. See [MySQL](/fork/mysql.md#the-wherejson-methods).

##### Arguments

| Argument                    | Type                                                                                               | Description                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| fieldExpression             | [FieldExpression](/api/types/#type-fieldexpression)                                                | Reference to column / json field, which is tested for being a superset |
| jsonObjectOrFieldExpression | Object&nbsp;&#124;&nbsp;Array&nbsp;&#124;&nbsp;[FieldExpression](/api/types/#type-fieldexpression) | To which to compare                                                    |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

::: code-group

```js [String]
const people = await Person.query()
  .joinRelated('mentor')
  .whereJsonSupersetOf('people.awards', 'mentor.awards');

// These people have won all the awards of their mentor. They might have won
// some additional awards too since their awards are a superset of the mentor's.

const movies = await Movie.query().whereJsonSupersetOf(
  'metadata',
  { genres: ['drama'] }
);

// These movies have the genre "drama", but they might have additional
// genres and other metadata as well.
```

```js [Object]
const people = await Person.query()
  .joinRelated({ mentor: true })
  .whereJsonSupersetOf('people.awards', 'mentor.awards');

// These people have won all the awards of their mentor. They might have won
// some additional awards too since their awards are a superset of the mentor's.

const movies = await Movie.query().whereJsonSupersetOf(
  'metadata',
  { genres: ['drama'] }
);

// These movies have the genre "drama", but they might have additional
// genres and other metadata as well.
```

:::

Object and array are always their own supersets.

For arrays this means that left side matches if it has all the elements listed in the right hand side. e.g.

```
[1,2,3] isSuperSetOf [2] => true
[1,2,3] isSuperSetOf [2,1,3] => true
[1,2,3] isSuperSetOf [2,null] => false
[1,2,3] isSuperSetOf [] => true
```

`whereJsonNotSupersetOf()` and `whereJsonNotSubsetOf()` don't match rows where a field in the comparison is missing or `NULL`. For example, for the table

```
 id |    jsonObject
----+--------------------------
  1 | {}
  2 | NULL
  3 | {"a": 1}
  4 | {"a": 1, "b": 2}
  5 | {"a": ["3"], "b": ["3"]}
```

this query:

```js
builder.whereJsonNotSupersetOf('jsonObject:a', 'jsonObject:b');
```

returns only the row `4`, which has the keys `a` and `b`, and `a` doesn't contain `b`. It doesn't return the rows that don't have `jsonObject.a` or `jsonObject.b`.

## orWhereJsonSupersetOf()

See [whereJsonSupersetOf](/api/query-builder/find-methods.html#wherejsonsupersetof)

## andWhereJsonSupersetOf()

The same as [whereJsonSupersetOf](/api/query-builder/find-methods.html#wherejsonsupersetof).

## whereJsonNotSupersetOf()

See [whereJsonSupersetOf](/api/query-builder/find-methods.html#wherejsonsupersetof)

## andWhereJsonNotSupersetOf()

The same as [whereJsonNotSupersetOf](/api/query-builder/find-methods.html#wherejsonnotsupersetof).

## orWhereJsonNotSupersetOf()

See [whereJsonSupersetOf](/api/query-builder/find-methods.html#wherejsonsupersetof)

## whereJsonSubsetOf()

```js
queryBuilder = queryBuilder.whereJsonSubsetOf(
  fieldExpression,
  jsonObjectOrFieldExpression
);
```

Where left hand json field reference is a subset of the right hand json value or reference.

Object and array are always their own subsets. Works on postgres, MySQL and [SQLite](/api/types/#on-sqlite), where the right side is a JSON value, and throws on other databases.

See [whereJsonSupersetOf](/api/query-builder/find-methods.html#wherejsonsupersetof)

##### Arguments

| Argument                    | Type                                                                                               | Description                                                          |
| --------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| fieldExpression             | [FieldExpression](/api/types/#type-fieldexpression)                                                | Reference to column / json field, which is tested for being a subset |
| jsonObjectOrFieldExpression | Object&nbsp;&#124;&nbsp;Array&nbsp;&#124;&nbsp;[FieldExpression](/api/types/#type-fieldexpression) | To which to compare                                                  |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereJsonSubsetOf()

See [whereJsonSubsetOf](/api/query-builder/find-methods.html#wherejsonsubsetof)

## andWhereJsonSubsetOf()

The same as [whereJsonSubsetOf](/api/query-builder/find-methods.html#wherejsonsubsetof).

## whereJsonNotSubsetOf()

See [whereJsonSubsetOf](/api/query-builder/find-methods.html#wherejsonsubsetof)

## andWhereJsonNotSubsetOf()

The same as [whereJsonNotSubsetOf](/api/query-builder/find-methods.html#wherejsonnotsubsetof).

## orWhereJsonNotSubsetOf()

See [whereJsonSubsetOf](/api/query-builder/find-methods.html#wherejsonsubsetof)

## whereJsonIsArray()

```js
queryBuilder = queryBuilder.whereJsonIsArray(fieldExpression);
```

Where json field reference is an array. Works on postgres, MySQL and [SQLite](/api/types/#on-sqlite), and throws on other databases.

##### Arguments

| Argument        | Type                                                | Description |
| --------------- | --------------------------------------------------- | ----------- |
| fieldExpression | [FieldExpression](/api/types/#type-fieldexpression) |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereJsonIsArray()

See [whereJsonIsArray](/api/query-builder/find-methods.html#wherejsonisarray)

## whereJsonNotArray()

Where json field reference isn't an array. A `NULL` or missing field isn't an array, so those rows are found too. See [whereJsonIsArray](/api/query-builder/find-methods.html#wherejsonisarray)

## orWhereJsonNotArray()

See [whereJsonIsArray](/api/query-builder/find-methods.html#wherejsonisarray)

## whereJsonIsObject()

```js
queryBuilder = queryBuilder.whereJsonIsObject(fieldExpression);
```

Where json field reference is an object. Works on postgres, MySQL and [SQLite](/api/types/#on-sqlite), and throws on other databases.

##### Arguments

| Argument        | Type                                                | Description |
| --------------- | --------------------------------------------------- | ----------- |
| fieldExpression | [FieldExpression](/api/types/#type-fieldexpression) |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereJsonIsObject()

See [whereJsonIsObject](/api/query-builder/find-methods.html#wherejsonisobject)

## whereJsonNotObject()

Where json field reference isn't an object. A `NULL` or missing field isn't an object, so those rows are found too. See [whereJsonIsObject](/api/query-builder/find-methods.html#wherejsonisobject)

## orWhereJsonNotObject()

See [whereJsonIsObject](/api/query-builder/find-methods.html#wherejsonisobject)

## whereJsonPathExists()

```js
queryBuilder = queryBuilder.whereJsonPathExists(column, path);
```

Where the JSON in the column has a value at the JSON path, like `$.address.city` or `$.tags[0]`. A JSON `null` at the path counts as a value. The path is bound.

| Database        | SQL                                       | The path                                                    |
| --------------- | ----------------------------------------- | ----------------------------------------------------------- |
| PostgreSQL      | `column::jsonb @? path::jsonpath`         | A jsonpath, which can filter: `$.tags[*] ? (@ == "horror")` |
| MySQL, MariaDB  | `json_contains_path(column, 'one', path)` | `$.a.b`, `$[0]`, `$.*`, `$**.b`                             |
| SQLite          | `json_type(column, path) is not null`     | `$.a.b`, `$.a[0]`                                           |

```js
// The movies whose studio has a city, null included.
const movies = await Movie.query().whereJsonPathExists('data', '$.studio.city');

// The movies without tags.
await Movie.query().whereNot((query) => query.whereJsonPathExists('data', '$.tags'));

// PostgreSQL: the movies tagged horror.
await Movie.query().whereJsonPathExists('data', '$.tags[*] ? (@ == "horror")');
```

The database rejects a path it can't read.

##### Arguments

| Argument | Type                                        | Description                            |
| -------- | ------------------------------------------- | -------------------------------------- |
| column   | string&nbsp;&#124;&nbsp;[ReferenceBuilder](/api/objection/#ref) | The column of the JSON. |
| path     | string                                      | The JSON path, from `$`.               |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereJsonPathExists()

See [whereJsonPathExists](/api/query-builder/find-methods.html#wherejsonpathexists)

## whereJsonHasAny()

```js
queryBuilder = queryBuilder.whereJsonHasAny(fieldExpression, keys);
```

Where any of given strings is found from json object keys, the string items of an array, or a string. Works on postgres, MySQL and [SQLite](/api/types/#on-sqlite), and throws on other databases.

::: tip
Only the string items of arrays are matched. To check if an array contains an item of another type, use [whereJsonSupersetOf](/api/query-builder/find-methods.html#wherejsonsupersetof) with an array: `whereJsonSupersetOf('numbers', [1])`.
:::

##### Arguments

| Argument        | Type                                                | Description                                  |
| --------------- | --------------------------------------------------- | -------------------------------------------- |
| fieldExpression | [FieldExpression](/api/types/#type-fieldexpression) |
| keys            | string&nbsp;&#124;&nbsp;string[]                    | Strings that are looked from object or array |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereJsonHasAny()

See [whereJsonHasAny](/api/query-builder/find-methods.html#wherejsonhasany)

## whereJsonHasAll()

```js
queryBuilder = queryBuilder.whereJsonHasAll(fieldExpression, keys);
```

Where all of given strings are found from json object keys, the string items of an array, or a string. Works on postgres, MySQL and [SQLite](/api/types/#on-sqlite), and throws on other databases.

::: tip
Only the string items of arrays are matched. To check if an array contains items of another type, use [whereJsonSupersetOf](/api/query-builder/find-methods.html#wherejsonsupersetof) with an array: `whereJsonSupersetOf('numbers', [1, 2])`.
:::

##### Arguments

| Argument        | Type                                                | Description                                  |
| --------------- | --------------------------------------------------- | -------------------------------------------- |
| fieldExpression | [FieldExpression](/api/types/#type-fieldexpression) |
| keys            | string&nbsp;&#124;&nbsp;string[]                    | Strings that are looked from object or array |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## orWhereJsonHasAll()

See [whereJsonHasAll](/api/query-builder/find-methods.html#wherejsonhasall)

## whereJsonOverlaps()

```js
queryBuilder = queryBuilder.whereJsonOverlaps(
  fieldExpression,
  jsonObjectOrFieldExpression
);
```

MySQL only. Where the json field and the json value or reference overlap: two arrays share an item, two objects share a key and value, or an array contains a scalar. Uses `JSON_OVERLAPS()`, which can use multi-valued indexes. On postgres it throws `whereJsonOverlaps is only supported on mysql.`, and on MariaDB it needs 10.9 or newer. See [MySQL](/fork/mysql.md#wherejsonoverlaps-and-wherejsonnotoverlaps).

##### Arguments

| Argument                    | Type                                                                                               | Description          |
| --------------------------- | -------------------------------------------------------------------------------------------------- | -------------------- |
| fieldExpression             | [FieldExpression](/api/types/#type-fieldexpression)                                                | Reference to a field |
| jsonObjectOrFieldExpression | Object&nbsp;&#124;&nbsp;Array&nbsp;&#124;&nbsp;[FieldExpression](/api/types/#type-fieldexpression) | To which to compare  |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

```js
const movies = await Movie.query().whereJsonOverlaps('metadata:genres', ['comedy', 'thriller']);
```

## orWhereJsonOverlaps()

See [whereJsonOverlaps](/api/query-builder/find-methods.html#wherejsonoverlaps)

## andWhereJsonOverlaps()

The same as [whereJsonOverlaps](/api/query-builder/find-methods.html#wherejsonoverlaps).

## whereJsonNotOverlaps()

MySQL only. The negation of [whereJsonOverlaps](/api/query-builder/find-methods.html#wherejsonoverlaps). A NULL or missing field doesn't overlap anything, so rows without the field are found.

```js
// Movies that have none of the genres.
const movies = await Movie.query().whereJsonNotOverlaps('metadata:genres', ['comedy', 'thriller']);
```

## andWhereJsonNotOverlaps()

The same as [whereJsonNotOverlaps](/api/query-builder/find-methods.html#wherejsonnotoverlaps).

## orWhereJsonNotOverlaps()

See [whereJsonNotOverlaps](/api/query-builder/find-methods.html#wherejsonnotoverlaps)
