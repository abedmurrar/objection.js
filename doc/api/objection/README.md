---
sidebar: auto
---

# `module` objection

```js
const objection = require('objection');
const { Model, ref } = require('objection');
```

The objection module is what you get when you import objection. It has a bunch of properties that are listed below. `require('objection')` and `import { Model } from 'objection'` give the same classes. Files inside the package can't be imported. See [Only the package entry can be imported](/fork/breaking-changes.html#only-the-package-entry-can-be-imported).

## Model

```js
const { Model } = require('objection');
```

[The model class](/api/model/)

## QueryBuilder

```js
const { QueryBuilder } = require('objection');
```

[The query builder class](/api/query-builder/). Extend it to create a [custom query builder](/recipes/custom-query-builder.html). In TypeScript, a custom query builder also needs a `'~rebind'` declaration. See [Custom query builders need one declaration](/fork/typescript.html#custom-query-builders-need-one-declaration).

## QueryBuilderBase

```js
const { QueryBuilderBase } = require('objection');
```

The base class of [QueryBuilder](/api/query-builder/).

## QueryBuilderOperation

```js
const { QueryBuilderOperation } = require('objection');
```

The base class of the operations a query is made of. Every operation matches it, so `query.clear(QueryBuilderOperation)` removes all operations of the query.

##### Examples

[has()](/api/query-builder/other-methods.html#has) and [clear()](/api/query-builder/other-methods.html#clear) find operations by name, by a regular expression or by class:

```js
const { QueryBuilderOperation } = require('objection');

const query = Movie.query().where('releaseYear', '>', 2020).orderBy('title');

query.has('where'); // true
query.has(/order/); // true
query.has(QueryBuilderOperation); // true, the query has operations

// select `movies`.* from `movies` where `releaseYear` > 2020
query.clear('orderBy');
```

## Relation

```js
const {
  Relation,
  BelongsToOneRelation,
  HasOneRelation,
  HasManyRelation,
  ManyToManyRelation,
  HasOneThroughRelation,
} = require('objection');
```

The [relation](/api/types/#class-relation) classes. They are the same classes as `Model.BelongsToOneRelation`, `Model.HasOneRelation` and so on, which are used as the `relation` of a [RelationMapping](/api/types/#type-relationmapping). `Relation` is the base class of the others.

## RelationExpression

```js
const { RelationExpression } = require('objection');
```

The class of parsed [relation expressions](/api/types/#type-relationexpression). `RelationExpression.create(expr)` parses a string or an object expression. The query builder methods take strings and objects, so you don't need it to pass expressions to them.

##### Examples

```js
const { RelationExpression } = require('objection');

const expr = RelationExpression.create('[directedMovies, actedIn.actors]');

// Is an expression inside another one?
expr.isSubExpression('actedIn.actors'); // true
expr.isSubExpression('[directedMovies, actedIn]'); // true
expr.isSubExpression('directedMovies.reviews'); // false

// Merge two expressions.
RelationExpression.create('directedMovies').merge('actedIn.actors').toString(); // '[directedMovies, actedIn.actors]'

// The relations a graph of models has.
const graph = Person.fromJson({
  name: 'Ada Brook',
  directedMovies: [{ title: 'The Long Night' }],
  actedIn: [{ title: 'Paper Moons', actors: [] }],
});
RelationExpression.fromModelGraph(graph).toString(); // '[directedMovies, actedIn.actors]'
```

To limit the relations that a query loads or a graph inserts, use [allowGraph()](/api/query-builder/eager-methods.html#allowgraph) instead of checking expressions yourself.

## defineRelations

```js
const { defineRelations } = require('objection');
```

Returns the relation mappings it's given, unchanged. It only exists for TypeScript: it keeps the literal names of `extra` columns, so that the relation types inferred from `relationMappings` include them. It takes an object or a function that returns one. See [Relations inferred from `relationMappings`](/fork/typescript.html#relations-inferred-from-relationmappings).

##### Examples

```ts
import { Model, defineRelations } from 'objection';

class Person extends Model {
  static tableName = 'people';

  static relationMappings = defineRelations(() => ({
    actedIn: {
      relation: Model.ManyToManyRelation,
      modelClass: Movie,
      join: {
        from: 'people.id',
        through: {
          from: 'movie_actors.personId',
          to: 'movie_actors.movieId',
          extra: ['characterName', 'billingOrder'],
        },
        to: 'movies.id',
      },
    },
  }));
}
```

## initialize

```js
const { initialize } = require('objection');
```

For some queries objection needs to perform asynchronous operations in preparation, like fetch table metadata from the db. Objection does these preparations on-demand the first time such query is executed. However, some methods like `toKnexQuery` need these preparations to have been made so that the query can be built synchronously. In these cases you can use `initialize` to "warm up" the models and do all needed async preparations needed. You only need to call this function once if you choose to use it.

Calling this function is completely optional. If some method requires this to have been called, they will throw a clear error message asking you to do so. These cases are extremely rare, but this function is here for those cases.

You can also call this function if you want to be in control of when these async preparation operations get executed. It can be helpful for example in tests.

##### Examples

```js
const { initialize } = require('objection');

await initialize(knex, [Person, Movie, Studio, Review]);
```

If knex has been installed for the `Model` globally, you can omit the first argument.

```js
const { initialize } = require('objection');

await initialize([Person, Movie, Studio, Review]);
```

## transaction

```js
const { transaction } = require('objection');
```

[The transaction function](/guide/transactions.html). It runs a callback in a transaction, and commits when the callback's promise resolves, or rolls back when it rejects or throws.

##### Examples

Pass model classes to get copies of them bound to the transaction. Every query of the bound classes runs in the transaction:

```js
const { transaction } = require('objection');

const ada = await transaction(Person, Movie, async (Person, Movie) => {
  const ada = await Person.query().insert({ name: 'Ada Brook' });
  await Movie.query().insert({ title: 'The Long Night', directorId: ada.id });

  return ada;
});
```

Or pass a knex instance, and pass the transaction to each query:

```js
try {
  await transaction(Person.knex(), async (trx) => {
    await Person.query(trx).insert({ name: 'Sam Reed' });
    throw new Error('Something went wrong');
  });
} catch (err) {
  // The insert was rolled back.
}
```

With a knex instance, the config of knex's `transaction()` comes third, like the isolation level:

```js
await transaction(Person.knex(), async (trx) => {
  // ...
}, { isolationLevel: 'serializable' });
```

With `attempts`, the callback runs again in a new transaction after a deadlock or a serialization failure, up to that many times in all: `{ attempts: 3 }`. See [running again after a deadlock](/guide/transactions.html#running-again-after-a-deadlock). `transaction.start()` has no callback, and rejects `attempts`.

The transaction has `trx.afterCommit(callback)` and `trx.afterRollback(callback)`, which run the callback after the transaction commits or rolls back. See [after commit and after rollback](/guide/transactions.html#after-commit-and-after-rollback).

`transaction.start()` starts a transaction without a callback. It takes a model class or a knex instance. You then commit or roll back yourself:

```js
const trx = await transaction.start(Person);

try {
  await Person.query(trx).insert({ name: 'Lia Park' });
  await trx.commit();
} catch (err) {
  await trx.rollback();
  throw err;
}
```

### transaction.afterCommit()

```js
await transaction.afterCommit(trxOrKnex, callback);
await transaction.afterRollback(trxOrKnex, callback);
```

Registers a callback that runs after the transaction commits, or after it rolls back, like [trx.afterCommit()](/guide/transactions.html#after-commit-and-after-rollback). It takes the transaction as an argument, so it works with any knex transaction, also one that knex started, and with code that may or may not run in a transaction.

| Argument  | Type                                | Description                                                                                                                                                        |
| --------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| trxOrKnex | Transaction, knex, null, undefined  | In a transaction, the callback is registered and the promise resolves right away. Otherwise `afterCommit()` runs the callback now, and `afterRollback()` never does. |
| callback  | function                            | Called without arguments. It can return a promise, which is awaited.                                                                                              |

```js
const { transaction } = require('objection');

async function createPerson(attrs, trxOrKnex) {
  const person = await Person.query(trxOrKnex).insert(attrs);
  await transaction.afterCommit(trxOrKnex, () => mailer.sendWelcome(person.email));
  return person;
}
```

## ref

```js
const { ref } = require('objection');
```

Factory function that returns a [ReferenceBuilder](/api/types/#class-referencebuilder) instance, that makes it easier to refer to tables, columns, json attributes etc. [ReferenceBuilder](/api/types/#class-referencebuilder) can also be used to type cast and alias the references.

See [FieldExpression](/api/types/#type-fieldexpression) for more information about how to refer to json fields. JSON field expressions work on postgres and [MySQL](/fork/mysql.html#json-field-expressions), and throw an error on other databases. The keys of the path are escaped.

`Model.ref()` refers to a column of the model and qualifies it with the model's table, or the alias of the table in the query. In TypeScript the column must be a property of the model: `Person.ref('name')`, `Person.ref('p.name')`, `Person.ref('contact:email')` or `Person.ref('*')`. Pass the expression as a type argument for columns the model doesn't declare: `Person.ref<'legacy_column'>('legacy_column')`.

##### Examples

```js
const { ref } = require('objection');

await Movie.query()
  .select([
    'movies.id',
    ref('movies.metadata:genres[0]')
      .castText()
      .as('genre'),
    ref('movies.metadata:budget')
      .castInt()
      .as('budget')
  ])
  .join(
    'studios',
    ref('movies.studioId'),
    '=',
    ref('studios.id')
  )
  .where(ref('movies.metadata:boxOffice').castInt(), '>', ref('movies.metadata:budget').castInt());
```

A string on the right side of `where()` is a value. Use `ref()` to compare two columns, or to set a column from a column:

::: code-group

```js [String]
// select `people`.`name` from `people` inner join `people` as `mentor` on `mentor`.`id` = `people`.`mentorId`
// where `people`.`birthDate` < `mentor`.`birthDate`
await Person.query().select('people.name').joinRelated('mentor').where('people.birthDate', '<', ref('mentor.birthDate'));

// update `reviews` set `score` = `score` + 1 where `movieId` = 1
await Review.query().patch({ score: ref('score').plus(1) }).where('movieId', 1);
```

```js [Object]
// select `people`.`name` from `people` inner join `people` as `mentor` on `mentor`.`id` = `people`.`mentorId`
// where `people`.`birthDate` < `mentor`.`birthDate`
await Person.query()
  .select('people.name')
  .joinRelated({ mentor: true })
  .where('people.birthDate', '<', ref('mentor.birthDate'));

// update `reviews` set `score` = `score` + 1 where `movieId` = 1
await Review.query().patch({ score: ref('score').plus(1) }).where('movieId', 1);
```

:::

`Model.ref()` follows the alias of the table, so the same code works with and without `alias()`:

::: code-group

```js [String]
// select `m`.`id`, `m`.`title`, `reviews`.`score` as `reviewScore`
// from `movies` as `m` inner join `reviews` on `reviews`.`movieId` = `m`.`id`
await Movie.query()
  .alias('m')
  .joinRelated('reviews')
  .select(Movie.ref('id'), Movie.ref('title'), Review.ref('score').as('reviewScore'));
```

```js [Object]
// select `m`.`id`, `m`.`title`, `reviews`.`score` as `reviewScore`
// from `movies` as `m` inner join `reviews` on `reviews`.`movieId` = `m`.`id`
await Movie.query()
  .alias('m')
  .joinRelated({ reviews: true })
  .select(Movie.ref('id'), Movie.ref('title'), Review.ref('score').as('reviewScore'));
```

:::

`withGraphJoined` and `joinRelated` methods also use `:` as a separator which can lead to ambiquous queries when combined with json references. For example:

```
contact:address.city
```

Can mean two things:

1. column `city` of the relation `contact.address`
2. field `city` of the `address` object inside `contact` column

When used with `withGraphJoined` and `joinRelated` you can use the `from` method of the `ReferenceBuilder` to specify the table:

::: code-group

```js [String]
await Person.query()
  .withGraphJoined('mentees.mentees')
  .where(ref('contact:email').castText().from('mentees:mentees'), 'nina@example.com');
```

```js [Object]
await Person.query()
  .withGraphJoined({ mentees: { mentees: true } })
  .where(ref('contact:email').castText().from('mentees:mentees'), 'nina@example.com');
```

:::

## raw

```js
const { raw } = require('objection');
```

Factory function that returns a [RawBuilder](/api/types/#class-rawbuilder) instance. [RawBuilder](/api/types/#class-rawbuilder) is a wrapper for knex raw method that doesn't depend on knex. Instances of [RawBuilder](/api/types/#class-rawbuilder) are converted to knex raw instances lazily when the query is executed.

Also see [the raw query recipe](/recipes/raw-queries.html).

##### Examples

When using raw SQL segments in queries, it's a good idea to use placeholders instead of adding user input directly to the SQL to avoid injection errors. Placeholders are sent to the database engine which then takes care of interpolating the SQL safely.

You can use `??` as a placeholder for identifiers (column names, aliases etc.) and `?` for values.

```js
const { raw } = require('objection');

const result = await Review.query()
  .select(raw('coalesce(sum(??), 0) as ??', ['score', 'scoreSum']))
  .where(raw('?? >= ?', ['score', 8]));

console.log(result[0].scoreSum);
```

You can use `raw` in insert and update queries too:

```js
await Review.query().patch({
  score: raw('score + ?', 1)
});
```

You can also use named placeholders. `:someName:` for identifiers (column names, aliases etc.) and `:someName` for values. The `*Raw` methods of the query builder, like `whereRaw()` and `orderByRaw()`, take them too. objection turns them into `??` and `?` before knex sees them: since 5.14.1, a name with `$'` or `` $` `` in it stays inside its quotes, see [named bindings](/fork/knex.md#named-bindings-of-raw-sql).

```js
await Review.query()
  .select(
    raw('coalesce(sum(:sumColumn:), 0) as :alias:', {
      sumColumn: 'score',
      alias: 'scoreSum'
    })
  )
  .where(
    raw(':column: >= :minScore', {
      column: 'score',
      minScore: 8
    })
  );
```

You can nest `ref`, `raw`, `val` and query builders (both knex and objection) in `raw` calls

```js
const { val } = require('objection')

await Review
  .query()
  .select(raw('coalesce(:sumQuery, 0) as :alias:', {
    sumQuery: Review.query().sum('score'),
    alias: 'scoreSum'
  }))
  .where('score', '<', raw(':value1 + :value2', {
    value1: val(5),
    value2: knex.raw('3')
  }));
```

## val

```js
const { val } = require('objection');
```

Factory function that returns a [ValueBuilder](/api/types/#class-valuebuilder) instance. [ValueBuilder](/api/types/#class-valuebuilder) helps build values of different types.

##### Examples

```js
const { val, ref, raw } = require('objection');

// Compare json objects
await Person.query().where(
  ref('people.contact'),
  '=',
  val({ email: 'lia@example.com' })
);

// Compare with an array (postgres).
// select "people".* from "people" where "id" = any(CAST(ARRAY[1, 3] AS integer[]))
await Person.query().where('id', '=', raw('any(?)', [val([1, 3]).asArray().castTo('integer[]')]));
```

Select a constant, for example to tell the rows of a union apart:

```js
// select `id`, `name`, 'person' as `type` from `people`
// union all select `id`, `title` as `name`, 'movie' as `type` from `movies`
const rows = await Person.query()
  .select('id', 'name', val('person').as('type'))
  .unionAll(Movie.query().select('id', 'title as name', val('movie').as('type')));
```

## fn

```js
const { fn } = require('objection');
```

Factory function that returns a [FunctionBuilder](/api/types/#class-functionbuilder) instance. `fn` helps calling SQL functions. The signature is:

```js
const functionBuilder = fn(functionName, ...args);
```

For example:

```js
fn('coalesce', ref('runtimeMinutes'), 0);
```

The `fn` function also has shortcuts for most common functions:

```js
fn.now();
fn.now(precision);
fn.coalesce(...args);
fn.concat(...args);
fn.sum(...args);
fn.avg(...args);
fn.min(...args);
fn.max(...args);
fn.count(...args);
fn.upper(...args);
fn.lower(...args);
```

All arguments are interpreted as values by default. Use `ref` to refer to columns. You can also pass `raw` instances, other `fn` instances, `QueryBuilders` knex builders, knex raw and anything else just like to any other objection method.

##### MySQL functions

`fn` has a [helper for every MySQL 8.4 built-in function](/fork/mysql.html#fn-helpers-for-mysql-functions), named in camel case: `fn.dateFormat()` calls `DATE_FORMAT()`, `fn.jsonArrayAgg()` calls `JSON_ARRAYAGG()` and so on. In TypeScript the helpers check the number of arguments and type the result, which `select(fn.x().as('alias'))` will use.

::: code-group

```js [String]
const { fn, ref } = require('objection');

await Movie.query()
  .joinRelated('reviews')
  .select(
    fn.dateFormat(Review.ref('createdAt'), '%Y-%m').as('month'),
    fn.groupConcat(Movie.ref('title'), { orderBy: [Movie.ref('title'), 'desc'], separator: ', ' }).as('titles'),
    fn.jsonArrayAgg(Review.ref('id')).as('reviewIds'),
  )
  .where(fn.timestampDiff('day', Review.ref('createdAt'), fn.now()), '<', 30)
  .whereNot(fn.jsonOverlaps(Movie.ref('metadata:genres'), ['horror', 'comedy']), 1)
  .groupBy('month');
```

```js [Object]
const { fn, ref } = require('objection');

await Movie.query()
  .joinRelated({ reviews: true })
  .select(
    fn.dateFormat(Review.ref('createdAt'), '%Y-%m').as('month'),
    fn.groupConcat(Movie.ref('title'), { orderBy: [Movie.ref('title'), 'desc'], separator: ', ' }).as('titles'),
    fn.jsonArrayAgg(Review.ref('id')).as('reviewIds'),
  )
  .where(fn.timestampDiff('day', Review.ref('createdAt'), fn.now()), '<', 30)
  .whereNot(fn.jsonOverlaps(Movie.ref('metadata:genres'), ['horror', 'comedy']), 1)
  .groupBy('month');
```

:::

- Objects and arrays passed as JSON documents (`fn.jsonContains()`, `fn.jsonSet()`, `fn.jsonObject()`...) are cast to JSON. Since 5.24.0, an object is a JSON value in the other functions too, as in `val()`: `fn.coalesce(ref('metadata'), {})`. `fn.jsonObject({ id: ref('id'), name: ref('name') })` builds `JSON_OBJECT('id', id, 'name', name)`.
- Functions with keywords in their syntax take the keyword as an argument, which is checked against the keywords MySQL accepts: `fn.dateAdd(date, 7, 'day')`, `fn.dateSub()`, `fn.addDate()`, `fn.subDate()`, `fn.timestampAdd('week', 2, date)`, `fn.timestampDiff('day', from, to)`, `fn.extract('year_month', date)`, `fn.cast(x, 'decimal(10,2)')`, `fn.convert(x, { using: 'utf8mb4' })`, `fn.getFormat('date', 'EUR')`, `fn.trim(str, { side: 'leading', remove: '0' })`, `fn.position(substr, str)`, `fn.char(codes, { using })`, `fn.match(columns, search, { mode: 'boolean' })`, `fn.groupConcat(exprs, { distinct, orderBy, separator })`, `fn.countDistinct(...exprs)`, `fn.jsonValue(doc, path, { returning: 'unsigned' })` and `fn.memberOf(value, array)`.
- Functions that only exist on MySQL throw an error when used with another database. Standard functions like `fn.round()`, `fn.length()` and `fn.trim()` work everywhere.
- Spatial functions and deprecated functions aren't included. Use `fn('NAME', ...args)` for them. `fn.jsonTable(json, path, columns)` is `JSON_TABLE()`, a table for `join()` and `from()`: see [Rows from JSON arrays](/recipes/rows-from-json-arrays.md).

##### Examples

```js
const { fn, ref } = require('objection');

// Compare nullable numbers
await Movie.query().where(fn('coalesce', ref('runtimeMinutes'), 0), '>', 100);

// The same example using the fn.coalesce shortcut
await Movie.query().where(fn.coalesce(ref('runtimeMinutes'), 0), '>', 100);

// The same example using an expression
await Movie.query().where(fn.coalesce(ref('runtimeMinutes'), 0).gt(100));
```

Functions work in `select()` with `as()`, and in `orderBy()`:

::: code-group

```js [String]
// select `id`, UPPER(`name`) as `upperName` from `people` order by LOWER(`name`) asc
await Person.query()
  .select('id', fn.upper(ref('name')).as('upperName'))
  .orderBy(fn.lower(ref('name')));

// Count the movies each person directed, zero included
await Person.query()
  .select('people.id', fn.count(ref('directedMovies.id')).as('movieCount'))
  .leftJoinRelated('directedMovies')
  .groupBy('people.id');
```

```js [Object]
// select `id`, UPPER(`name`) as `upperName` from `people` order by LOWER(`name`) asc
await Person.query()
  .select('id', fn.upper(ref('name')).as('upperName'))
  .orderBy(fn.lower(ref('name')));

// Count the movies each person directed, zero included
await Person.query()
  .select('people.id', fn.count(ref('directedMovies.id')).as('movieCount'))
  .leftJoinRelated({ directedMovies: true })
  .groupBy('people.id');
```

:::

`fn.now()` is `CURRENT_TIMESTAMP(6)`, and `fn.now(precision)` sets the number of fractional digits. On SQLite, `fn.now()` is `CURRENT_TIMESTAMP`, to the second, and a select returns it as text like `'2026-11-12 09:30:00'`. SQLite keeps at most 3 fractional digits: there `fn.now(1)` to `fn.now(3)` come from `strftime('%Y-%m-%d %H:%M:%f', 'now')`, like `'2026-11-12 09:30:00.123'`, and `fn.now(4)` to `fn.now(6)` throw. Before 5.16.0, SQLite dropped the precision without a word.

```js
await Review.query().patch({ createdAt: fn.now() }).where('id', 1);
```

## withSqlTags

```js
const result = withSqlTags(tags, fn);
```

Runs `fn`, and adds the tags to every query that it runs as a comment in the [sqlcommenter](https://google.github.io/sqlcommenter/spec/) format, like [sqlTags()](/api/query-builder/other-methods.html#sqltags) does for one query. The tags stay with the queries after an `await`, in callbacks and in transactions: Node's [AsyncLocalStorage](https://nodejs.org/api/async_context.html#class-asynclocalstorage) carries them.

```js
const { withSqlTags } = require('objection');

// With Express: `router.get('/movies/:id', tagged('show-movie', showMovie))`.
function tagged(action, handler) {
  return (req, res, next) =>
    withSqlTags({ route: req.route.path, action }, () => handler(req, res, next));
}
// select `movies`.* from `movies` where `movies`.`id` = ? /*action='show-movie',route='%2Fmovies%2F%3Aid'*/
```

- Returns what `fn` returns. A query that `fn` returns, like `() => Person.query()`, runs when it's awaited, which is after `withSqlTags()`, so it's started inside, and the result is its promise.
- A `withSqlTags()` inside another adds its tags to the outer ones, and wins for the keys that both have. The tags of `sqlTags()` win over both.
- The tags are what [sqlTags()](/api/query-builder/other-methods.html#sqltags) takes. Queries that objection doesn't run, like `knex('movies')` or the `begin` and `commit` of a transaction, have no tags.

See [Tagging queries with the request](/recipes/tagging-queries.md).

##### Arguments

| Argument | Type     | Description                                                   |
| -------- | -------- | ------------------------------------------------------------- |
| tags     | Object   | The tags: strings, numbers or booleans, by the name of the tag. |
| fn       | function | The function whose queries get the tags.                      |

##### Return value

| Type | Description                                                       |
| ---- | ----------------------------------------------------------------- |
| any  | What `fn` returns, or the promise of the query that `fn` returns. |

## withPrimary

```js
const result = withPrimary(fn);
```

Runs `fn`, and every query that it runs on the primary instead of a read replica of [Model.replicas()](/api/model/static-methods.html#static-replicas), like [usePrimary()](/api/query-builder/other-methods.html#useprimary) does for one query. For the reads right after a write, which a replica may not have yet. The scope stays with the queries after an `await` and in callbacks: Node's [AsyncLocalStorage](https://nodejs.org/api/async_context.html#class-asynclocalstorage) carries it.

```js
const { withPrimary } = require('objection');

// With Express: the requests that change data read on the primary after.
app.use((req, res, next) => (req.method === 'GET' ? next() : withPrimary(next)));
```

- Returns what `fn` returns. A query that `fn` returns, like `() => Person.query()`, runs when it's awaited, which is after `withPrimary()`, so it's started inside, and the result is its promise.
- Queries that objection doesn't run, like `knex('movies')`, run on the knex instance that runs them.

See [Read replicas](/recipes/read-replicas.md).

##### Arguments

| Argument | Type     | Description                                      |
| -------- | -------- | ------------------------------------------------ |
| fn       | function | The function whose queries run on the primary.   |

##### Return value

| Type | Description                                                       |
| ---- | ----------------------------------------------------------------- |
| any  | What `fn` returns, or the promise of the query that `fn` returns. |

## Expressions

`ref()`, `val()`, `fn()` and `raw()` have methods that build comparisons, conditions and arithmetic, so that expressions don't need to be written as raw SQL. Each method returns a new [FunctionBuilder](/api/types/#class-functionbuilder) and leaves the one it's called on as it is, so they can be chained, kept in a variable for several queries and used anywhere a `fn()` can: in `select()` with `.as()`, `where()`, `having()`, `orderBy()`, join callbacks, `patch()` and `onConflict().merge()` values, and as arguments of other functions.

```js
const { fn, ref, val } = require('objection');

await Review.query()
  .select(
    'id',
    val('review').as('type'),
    Review.ref('body').isNotBlank().or(Review.ref('score').gte(9)).as('featured'),
    Review.ref('score').gt(5).as('positive'),
  )
  .where(Review.ref('score').between(1, 10))
  .orderBy(Review.ref('movieId').eq(movie.id), 'desc');

// Add the five minutes of the end credits
await Movie.query()
  .patch({ runtimeMinutes: Movie.ref('runtimeMinutes').plus(5) })
  .where('releaseYear', '>=', 2020);

// Never go below the lowest score
await Review.query().patch({ score: fn.greatest(Review.ref('score').minus(1), 1) });
```

| Method                                                | SQL                              |
| ----------------------------------------------------- | -------------------------------- |
| `eq(value)`, `ne(value)`                              | `(a = value)`, `(a <> value)`. `eq(null)` is `IS NULL` and `ne(null)` is `IS NOT NULL`, like `where(column, null)` |
| `gt(value)`, `gte(value)`, `lt(value)`, `lte(value)`  | `(a > value)` ...                |
| `in(values)`, `notIn(values)`                         | `(a IN (...))`. Takes an array or a subquery. `in([])` matches nothing |
| `like(pattern)`, `between(min, max)`                  | `(a LIKE pattern)`, `(a BETWEEN min AND max)` |
| `isNull()`, `isNotNull()`                             | `(a IS NULL)`, `(a IS NOT NULL)` |
| `isBlank()`, `isNotBlank()`                           | NULL, an empty string or only spaces: `(COALESCE(TRIM(a), '') = '')` |
| `and(...conditions)`, `or(...conditions)`, `not()`    | `(a AND b AND ...)`, `(a OR b OR ...)`, `(NOT a)` |
| `plus(value)`, `minus(value)`, `times(value)`, `div(value)` | `(a + value)` ...           |

The SQL of every method is wrapped in parentheses, so expressions can be nested without thinking about operator precedence. Like the arguments of `fn()`, strings are values: use `ref()` or `Model.ref()` for columns. In TypeScript the values are checked against the type of the column: `Movie.ref('releaseYear').eq('2024')` is an error when `releaseYear` is a number. Dates can also be compared with strings.

Conditions are booleans on postgres and `0` or `1` on MySQL and SQLite. See [Expressions](/fork/expressions.html) for more examples and the SQL they generate.

##### fn.case()

`fn.case()` builds `CASE WHEN condition THEN result ... ELSE result END`, and `fn.case(value)` builds `CASE value WHEN other THEN result ... END`. Without `else()` the result is `NULL` when nothing matches.

```js
await Movie.query().select(
  fn
    .case(Movie.ref('studioId'))
    .when(1, 3)
    .when(2, 1)
    .else(0)
    .as('studioScore'),
  fn.case().when(Movie.ref('runtimeMinutes').gt(120), 'long').else('short').as('length'),
);
```

In TypeScript the type of the result is the union of the results: `'long' | 'short'` above.

##### fn.exists()

`fn.exists(query)` is `(EXISTS (query))`.

```js
await Movie.query().select('id', fn.exists(Movie.relatedQuery('reviews')).as('hasReviews'));
```

##### Filtered aggregates

`filter(condition)` of the aggregate functions (`fn.count()`, `fn.sum()`, `fn.avg()`, `fn.min()`, `fn.max()`, `fn.countDistinct()`, `fn.groupConcat()`, `fn.jsonArrayAgg()`, `fn.std()`, `fn.variance()`...) only aggregates the rows that match the condition. It's written as `CASE WHEN condition THEN value END`, which works on every database. Calling `filter()` again adds a condition with `AND`. `fn.count()` without arguments is `COUNT(*)`.

```js
await Review.query()
  .select(
    'movieId',
    fn.count().as('reviews'),
    fn.count().filter(Review.ref('score').gte(8)).as('positive'),
    fn.countDistinct(Review.ref('score')).filter(Review.ref('body').isNotNull()).as('distinctScores'),
    fn.avg(Review.ref('score')).filter(Review.ref('body').isNotBlank()).as('averageWrittenScore'),
  )
  .groupBy('movieId')
  .having(fn.count().gt(0));
```

##### Window functions

`over({ partitionBy, orderBy })` turns an aggregate or a window function into a window function call. Strings in `partitionBy` and `orderBy` are column names. `orderBy` takes a column, `[column, 'desc']`, or a list of them. The window functions are `fn.rowNumber()`, `fn.rank()`, `fn.denseRank()`, `fn.percentRank()`, `fn.cumeDist()`, `fn.ntile(buckets)`, `fn.lag(x, offset, default)`, `fn.lead(x, offset, default)`, `fn.firstValue(x)`, `fn.lastValue(x)` and `fn.nthValue(x, n)`, and they can only be used with `over()`. They work on postgres, MySQL 8 and SQLite 3.25 or newer.

```js
// The first two reviews of each movie
await Review.query()
  .from(
    Review.query()
      .select(
        'reviews.*',
        fn.rowNumber().over({ partitionBy: 'movieId', orderBy: ['createdAt', 'asc'] }).as('rn'),
      )
      .as('reviews'),
  )
  .where('rn', '<=', 2);

await Movie.query().select('id', fn.sum(Movie.ref('runtimeMinutes')).over({ partitionBy: 'studioId' }).as('studioRuntime'));
```

##### fn.excluded()

`fn.excluded(column)` is the value an upsert tried to insert: `VALUES(column)` on MySQL and `excluded.column` on postgres and SQLite.

```js
await Poster.query()
  .insert({ movieId: 1, url: 'https://example.com/long-night-2.jpg' })
  .onConflict('movieId')
  .merge({
    // Keep the posters of our own CDN.
    url: fn
      .case()
      .when(Poster.ref('url').like('https://cdn.example.com/%'), Poster.ref('url'))
      .else(fn.excluded('url')),
  });
```

## mixin

```js
const { mixin } = require('objection');
```

The mixin helper for applying multiple [plugins](/guide/plugins.html). `mixin(Model, [a, b])` is `b(a(Model))`.

##### Examples

A plugin is a function that takes a model class and returns a subclass of it. A plugin with options is a function that returns a plugin. These two set timestamps and trim some properties:

```js
const { mixin, Model } = require('objection');

const Timestamps =
  ({ createdAt = 'createdAt', updatedAt = 'updatedAt' } = {}) =>
  (Model) =>
    class extends Model {
      $beforeInsert(context) {
        this[createdAt] = this[updatedAt] = new Date();
        return super.$beforeInsert(context);
      }

      $beforeUpdate(opt, context) {
        this[updatedAt] = new Date();
        return super.$beforeUpdate(opt, context);
      }
    };

const Trim =
  (...props) =>
  (Model) =>
    class extends Model {
      $parseJson(json, opt) {
        json = super.$parseJson(json, opt);

        for (const prop of props) {
          if (typeof json[prop] === 'string') {
            json[prop] = json[prop].trim();
          }
        }

        return json;
      }
    };

class Review extends mixin(Model, [Timestamps(), Trim('body')]) {
  static tableName = 'reviews';
}

// insert into `reviews` (`body`, `createdAt`, `movieId`, `score`, `updatedAt`)
// values ('Gripping.', '2026-11-11 12:00:00.000', 1, 9, '2026-11-11 12:00:00.000')
await Review.query().insert({ movieId: 1, score: 9, body: '  Gripping. ' });
```

The hooks return what `super` returns instead of being `async`. An `async` hook works too, but objection only waits for hooks that return a promise, so the query then waits where it wouldn't have to. See "Hooks run without promises" in [What is faster](/fork/performance.html#what-is-faster).

## compose

```js
const { compose } = require('objection');
```

The compose helper for applying multiple [plugins](/guide/plugins.html). It combines plugins into one, which you can apply to several models.

##### Examples

With the `Timestamps` and `Trim` plugins of the [mixin](#mixin) example:

```js
const { compose, Model } = require('objection');

const plugins = compose(Timestamps(), Trim('body'));

class Review extends plugins(Model) {
  static tableName = 'reviews';
}
```

## snakeCaseMappers

```js
const { snakeCaseMappers } = require('objection');
```

Function for adding snake_case to camelCase conversion to objection models. Better documented [here](/recipes/snake-case-to-camel-case-conversion.html). The `snakeCaseMappers` function accepts an options object. The available options are:

| Option                            | Type    | Default | Description                                                                                                                                             |
| --------------------------------- | ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| upperCase                         | boolean | `false` | Set to `true` if your columns are UPPER_SNAKE_CASED.                                                                                                    |
| underscoreBeforeDigits            | boolean | `false` | When `true`, will place an underscore before digits (`foo1Bar2` becomes `foo_1_bar_2`). When `false`, `foo1Bar2` becomes `foo1_bar2`.                   |
| underscoreBetweenUppercaseLetters | boolean | `false` | When `true`, will place underscores between consecutive uppercase letters (`fooBAR` becomes `foo_b_a_r`). When `false`, `fooBAR` will become `foo_bar`. |
| noDoubleUnderscores               | boolean | `false` | When `true`, never places an underscore right after an existing one: `foo_1` stays `foo_1` instead of becoming `foo__1` with `underscoreBeforeDigits`, and `foo_Bar` becomes `foo_bar`. Off by default, as turning it on renames such columns. |
| preserveJsonKeys                  | boolean | `true`  | Only the column part of a [field expression](/api/types/#type-fieldexpression) used as a property name, like in `patch({ 'jsonColumn:someKey': value })`, is converted, and the JSON path is kept as written: `json_column:someKey`. With `false`, as before 5.0, the JSON keys are converted too (`json_column:some_key`), so the patch writes a key that `ref('json_column:someKey')` doesn't read. Keys of the objects stored in JSON columns are never converted. Will be `true` by default in 5.0. |

##### Examples

```js
const { Model, snakeCaseMappers } = require('objection');

class Person extends Model {
  static get columnNameMappers() {
    return snakeCaseMappers();
  }
}
```

The JSON keys of field expressions are kept as written. Convert them too, as before 5.0:

```js
class Movie extends Model {
  static tableName = 'movies';

  static get columnNameMappers() {
    return snakeCaseMappers({ preserveJsonKeys: false });
  }
}

// update movies set metadata = ... '{box_office}' ...
await Movie.query().patch({ 'metadata:boxOffice': 95000000 }).where('id', 1);
```

If your columns are UPPER_SNAKE_CASE

```js
const { Model, snakeCaseMappers } = require('objection');

class Person extends Model {
  static get columnNameMappers() {
    return snakeCaseMappers({ upperCase: true });
  }
}
```

The mappers have a `format()` that turns properties into columns and a `parse()` that turns columns into properties. Use them to check what an option does:

```js
const { format, parse } = snakeCaseMappers({ underscoreBeforeDigits: true });

format({ releaseYear: 2024, trailer1Url: 'https://example.com/trailer.mp4' });
// { release_year: 2024, trailer_1_url: 'https://example.com/trailer.mp4' }

parse({ trailer_1_url: 'https://example.com/trailer.mp4' });
// { trailer1Url: 'https://example.com/trailer.mp4' }

// Without the option, `trailer1Url` is `trailer1_url`.
snakeCaseMappers().format({ trailer1Url: 'https://example.com/trailer.mp4' });
// { trailer1_url: 'https://example.com/trailer.mp4' }
```

## knexSnakeCaseMappers

```js
const { knexSnakeCaseMappers } = require('objection');
```

Function for adding a snake_case to camelCase conversion to `knex`. Better documented [here](/recipes/snake-case-to-camel-case-conversion.html). The `knexSnakeCaseMappers` function accepts an options object. The available options are:

| Option                            | Type    | Default | Description                                                                                                                                             |
| --------------------------------- | ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| upperCase                         | boolean | `false` | Set to `true` if your columns are UPPER_SNAKE_CASED.                                                                                                    |
| underscoreBeforeDigits            | boolean | `false` | When `true`, will place an underscore before digits (`foo1Bar2` becomes `foo_1_bar_2`). When `false`, `foo1Bar2` becomes `foo1_bar2`.                   |
| underscoreBetweenUppercaseLetters | boolean | `false` | When `true`, will place underscores between consecutive uppercase letters (`fooBAR` becomes `foo_b_a_r`). When `false`, `fooBAR` will become `foo_bar`. |
| noDoubleUnderscores               | boolean | `false` | When `true`, never places an underscore right after an existing one: `foo_1` stays `foo_1` instead of becoming `foo__1` with `underscoreBeforeDigits`, and `foo_Bar` becomes `foo_bar`. Off by default, as turning it on renames such columns. |

##### Examples

```js
const { knexSnakeCaseMappers } = require('objection');
const Knex = require('knex');

const knex = Knex({
  client: 'postgres',

  connection: {
    host: '127.0.0.1',
    user: 'objection',
    database: 'objection_test'
  },

  ...knexSnakeCaseMappers()
});
```

If your columns are UPPER_SNAKE_CASE

```js
const { knexSnakeCaseMappers } = require('objection');
const Knex = require('knex');

const knex = Knex({
  client: 'postgres',

  connection: {
    host: '127.0.0.1',
    user: 'objection',
    database: 'objection_test'
  },

  ...knexSnakeCaseMappers({ upperCase: true })
});
```

## knexIdentifierMapping

```js
const { knexIdentifierMapping } = require('objection');
```

Like [knexSnakeCaseMappers](/api/objection/#knexsnakecasemappers), but can be used to make an arbitrary static mapping between column names and property names. In the examples, you would have identifiers `MyId`, `MyProp` and `MyAnotherProp` in the database and you would like to map them into `id`, `prop` and `anotherProp` in the code.

##### Examples

```js
const { knexIdentifierMapping } = require('objection');
const Knex = require('knex');

const knex = Knex({
  client: 'postgres',

  connection: {
    host: '127.0.0.1',
    user: 'objection',
    database: 'objection_test'
  },

  ...knexIdentifierMapping({
    MyId: 'id',
    MyProp: 'prop',
    MyAnotherProp: 'anotherProp'
  })
});
```

Note that you can pretty easily define the conversions in some static property of your model. In this example we have added a property `column` to jsonSchema and use that to create the mapping object.

```js
const { knexIdentifierMapping } = require('objection');
const Knex = require('knex');
const path = require('path')
const fs = require('fs');

// Path to your model folder.
const MODELS_PATH = path.join(__dirname, 'models');

const knex = Knex({
  client: 'postgres',

  connection: {
    host: '127.0.0.1',
    user: 'objection',
    database: 'objection_test'
  },

  // Go through all models and add conversions using the custom property
  // `column` in json schema.
  ...knexIdentifierMapping(fs.readdirSync(MODELS_PATH)
    .filter(it => it.endsWith('.js'))
    .map(it => require(path.join(MODELS_PATH, it)))
    .reduce((mapping, modelClass) => {
      const properties = modelClass.jsonSchema.properties;
      return Object.keys(properties).reduce((mapping, propName) => {
        mapping[properties[propName].column] = propName;
        return mapping;
      }, mapping);
    }, {})
  )
});
```

## Validator

```js
const { Validator } = require('objection');
```

The [Validator](/api/types/#class-validator) base class of custom validators.

## AjvValidator

```js
const { AjvValidator } = require('objection');
```

The [AjvValidator](/api/types/#class-ajvvalidator) class, the default validator.

##### Examples

Return one from `createValidator()` to set Ajv's options, or to add formats and keywords. Here with [ajv-formats](https://github.com/ajv-validator/ajv-formats) for `format: 'email'`, and `allErrors` to report every invalid property instead of the first one:

```js
const { Model, AjvValidator } = require('objection');
const addFormats = require('ajv-formats');

class Person extends Model {
  static jsonSchema = {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string', minLength: 1 },
      contact: {
        type: 'object',
        properties: {
          email: { type: 'string', format: 'email' },
        },
      },
    },
  };

  static createValidator() {
    return new AjvValidator({
      onCreateAjv: (ajv) => addFormats(ajv),
      options: { allErrors: true },
    });
  }
}
```

See [Custom validation](/recipes/custom-validation.html) for more.

## ValidationError

```js
const { ValidationError } = require('objection');
```

The [ValidationError](/api/types/#class-validationerror) class. `type` is `'ModelValidation'` for invalid models, `statusCode` is 400, and `data` has the errors of each property.

##### Examples

With the `Person` of the [AjvValidator](#ajvvalidator) example:

```js
try {
  await Person.query().insert({ name: '', contact: { email: 'not an email' } });
} catch (err) {
  if (err instanceof ValidationError) {
    console.log(err.data);
    // {
    //   name: [{ message: 'must NOT have fewer than 1 characters', keyword: 'minLength', params: { limit: 1 } }],
    //   'contact.email': [{ message: 'must match format "email"', keyword: 'format', params: { format: 'email' } }]
    // }
  }
}
```

See [Error handling](/recipes/error-handling.html) for the other types.

## NotFoundError

```js
const { NotFoundError } = require('objection');
```

The [NotFoundError](/api/types/#class-notfounderror) class, thrown by [throwIfNotFound()](/api/query-builder/other-methods.html#throwifnotfound). `statusCode` is 404, and `data` has the properties passed to `throwIfNotFound()`.

##### Examples

```js
try {
  await Person.query().findById(id).throwIfNotFound({ message: 'No such person', id });
} catch (err) {
  if (err instanceof NotFoundError) {
    err.message; // 'No such person'
    err.data; // { message: 'No such person', id }
  }
}
```

## DBError

```js
const { DBError } = require('objection');
```

The [DBError](https://github.com/Vincit/db-errors#dberror) from [db-errors](https://github.com/Vincit/db-errors) library. Every error of the database is wrapped in a `DBError` or one of the classes below, which extend it. `nativeError` is the error of the database driver. On MySQL and MariaDB this includes the errors that db-errors doesn't know, whose codes are newer than MySQL 5.6, like a query timeout: they get the class of their SQLSTATE, as db-errors gives the others. The errors that the `mariadb` driver raises itself, like a timeout of its pool, aren't the database's and stay as they are.

##### Examples

```js
const { UniqueViolationError, ForeignKeyViolationError } = require('objection');

try {
  // The Long Night has a poster already.
  await Poster.query().insert({ movieId: 1, url: 'https://example.com/long-night-2.jpg' });
} catch (err) {
  if (err instanceof UniqueViolationError) {
    // On postgres: err.table is 'posters', err.columns is ['movieId']
    // and err.constraint is 'posters_movieid_unique'.
  } else if (err instanceof ForeignKeyViolationError) {
    // ...
  }
}
```

Which properties are set depends on the database:

| Error                      | postgres                          | MySQL and MariaDB    | SQLite              |
| -------------------------- | --------------------------------- | -------------------- | ------------------- |
| `UniqueViolationError`     | `table`, `columns`, `constraint`  | `constraint`         | `table`, `columns`  |
| `ForeignKeyViolationError` | `table`, `constraint`             | `table`, `constraint` | none               |

On MySQL and MariaDB the `constraint` of a unique violation is the name of the unique index, as the database reports it: `posters.posters_movieid_unique` on MySQL 8.4 and `posters_movieid_unique` on MariaDB 11.4.

## ConstraintViolationError

```js
const { ConstraintViolationError } = require('objection');
```

The [ConstraintViolationError](https://github.com/Vincit/db-errors#constraintviolationerror) from [db-errors](https://github.com/Vincit/db-errors) library. MySQL and MariaDB report an ambiguous column name with the SQLSTATE of constraint violations; it is a `DBError` here, as on the other databases.

## UniqueViolationError

```js
const { UniqueViolationError } = require('objection');
```

The [UniqueViolationError](https://github.com/Vincit/db-errors#uniqueviolationerror) from [db-errors](https://github.com/Vincit/db-errors) library.

## NotNullViolationError

```js
const { NotNullViolationError } = require('objection');
```

The [NotNullViolationError](https://github.com/Vincit/db-errors#notnullviolationerror) from [db-errors](https://github.com/Vincit/db-errors) library.

## ForeignKeyViolationError

```js
const { ForeignKeyViolationError } = require('objection');
```

The [ForeignKeyViolationError](https://github.com/Vincit/db-errors#foreignkeyviolationerror) from [db-errors](https://github.com/Vincit/db-errors) library.

## CheckViolationError

```js
const { CheckViolationError } = require('objection');
```

The [CheckViolationError](https://github.com/Vincit/db-errors#checkviolationerror) from [db-errors](https://github.com/Vincit/db-errors) library. `constraint` is the constraint's name, except on SQLite, and `table` its table on Postgres and MariaDB. MySQL's message names no table. MariaDB checks a JSON column with a constraint named `table.column`, so invalid JSON text is a `CheckViolationError` there, and a `DataError` on MySQL and Postgres.

## DataError

```js
const { DataError } = require('objection');
```

The [DataError](https://github.com/Vincit/db-errors#dataerror) from [db-errors](https://github.com/Vincit/db-errors) library.
