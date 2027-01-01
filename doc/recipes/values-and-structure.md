# What is bound and what is SQL

A query has two parts: its values, which the database receives apart from the SQL as bindings, and its structure, the SQL itself: the names of tables and columns, operators, sort directions, types. A value can't change the statement, whatever it holds. A name can, so objection and knex quote names and check the rest of the structure, but a quoted name from a request can still name any column. Take values from a request as they are, and map names through a list you wrote, as in [Filtering and sorting from a request](/recipes/filtering-and-sorting.md). The examples use the [example schema](/guide/example-schema.md).

| Argument | Example | Sent as |
| --- | --- | --- |
| A value | `where('title', value)`, `whereIn('id', ids)`, `patch({ title })`, `val(value)`, `insert()` | A binding |
| A value in raw SQL | `raw('title = ?', [value])` | A binding |
| A count | `limit(n)`, `offset(n)`, `page(page, size)` | A binding. A value that isn't a count throws |
| A name | `where(column, ...)`, `select()`, `orderBy(column)`, `groupBy()`, `alias()`, `raw('??', [name])`, `raw(':name:', { name })`, `forceIndex(name)` | A quoted name, which can name any column |
| An operator | `where(column, operator, value)`, `having()` | SQL, from knex's list of operators. Another one throws |
| A sort direction | `orderBy(column, direction)` | `desc`, or `asc` for anything else |
| The side of the nulls | `orderBy(column, direction, nulls)` | SQL, if it's `first` or `last`. Anything else throws |
| A type | `castTo(type)` | SQL, if it's a type name. Anything else throws |
| A window frame | `over({ rows: [start, end] })` | SQL, if the bounds are integers or `null`. Anything else throws |
| A key of a JSON field | `ref('metadata:title')` | Escaped, so it can't end a string or add a binding |
| A modifier name, a relation expression | `modify(name)`, `withGraphFetched(expression)` | Looked up in the model: never SQL. An unknown one throws |
| A hint | `hintComment(text)` | An SQL comment. `/*` and `*/` throw |
| Raw SQL | `raw(sql)`, `whereRaw(sql)` | SQL, as it is: never from a request |

## Values are bindings

```js
const sql = (query) => query.toKnexQuery().toSQL().toNative();
const title = "x'; drop table movies; --";

const { sql: text, bindings } = sql(Movie.query().where('title', title));

// select `movies`.* from `movies` where `title` = ?
console.log(text);
// [ "x'; drop table movies; --" ]
console.log(bindings);
```

<!-- doc-test: run
const assert = require('node:assert/strict');
assert.deepEqual(bindings, [title]);
assert.ok(!text.includes(title));
-->

The value stays out of the SQL, in every method that takes one: `whereIn()`, `insert()`, `patch()`, `val()` in an [expression](/fork/expressions.md), and the `?` of raw SQL.

```js
const queries = [
  Movie.query().whereIn('id', [1, title]),
  Movie.query().patch({ title }).where('id', 1),
  Movie.query().select(fn.coalesce(ref('title'), val(title)).as('title')),
  Movie.query().whereRaw('title = ?', [title]),
];
```

<!-- doc-test: run
for (const query of queries) {
  const native = sql(query);
  assert.ok(native.bindings.includes(title));
  assert.ok(!native.sql.includes(title));
}
-->

**A request can send an object where you expect a string**, as its body is JSON: `{ "title": { "title": 1, "studioId": 2 } }`. The `mysql` driver and mysql2 before 3.17.0 write an object into the SQL as `` `key` = value ``, so objection throws for it with those drivers. See [an object as a value, with older drivers](/fork/mysql.md#an-object-as-a-value-with-older-drivers). A [jsonSchema](/guide/validation.md) with `title: { type: 'string' }` rejects it on every database, before the query is built.

**A date of a request can be invalid.** `new Date('oops')` doesn't throw. In a patch, MySQL with `mysql2` and SQLite store it as `null`, without an error. PostgreSQL and the `mariadb` driver throw. Check it with `Number.isNaN(date.getTime())` before the query. See [an invalid date as a value](/fork/mysql.md#an-invalid-date-as-a-value).

**The driver has to escape right.** `mysql2` and `mariadb` write the bindings into the SQL on the client, and older versions do it wrong for some connections, like those in `latin1`. See [driver versions with security fixes](/fork/mysql.md#driver-versions-with-security-fixes).

## A number matches text on MySQL

A binding can still find the wrong rows. MySQL and MariaDB compare a number with text as numbers, and text that doesn't start with a digit is `0`. So where your code expects a string, a request that sends the number `0` finds every row whose text isn't a number:

<!-- doc-test: only mysql -->

```js
// The body of a request: { "title": 0 }
const body = { title: 0 };

// Every movie whose title doesn't start with a digit.
const wrong = await Movie.query().where('title', body.title);
```

<!-- doc-test: run
if (typeof wrong !== 'undefined') {
  const all = await Movie.query();
  const expected = all.filter((movie) => !/^\s*[-+.]?\d/.test(movie.title));
  assert.ok(expected.length > 0);
  assert.deepEqual(wrong.map((movie) => movie.id).sort(), expected.map((movie) => movie.id).sort());

  const byFalse = await Movie.query().where('title', false);
  assert.deepEqual(byFalse.map((movie) => movie.id).sort(), wrong.map((movie) => movie.id).sort());
}
-->

`false` is the number `0` there, so `{ "title": false }` finds the same rows.

That is dangerous for a secret, like `where('resetToken', body.token)`, as `0` and `false` match the token of someone else. Check the type of what a request sends before the query, with the schema of the route or by hand:

```js
function findByTitle(title) {
  if (typeof title !== 'string') {
    throw new Error('the title must be a string');
  }

  return Movie.query().where('title', title);
}
```

<!-- doc-test: throws: the title must be a string -->

```js
await findByTitle(0);
```

<!-- doc-test: run
assert.deepEqual(await findByTitle('0'), []);
-->

`String(title)` works too: the text `'0'` only finds the title `0`. A `jsonSchema` checks what you insert and patch, not the values of a `where()`. The comparison with a number is slow too, as it can't use an index on the text column.

## Text that isn't a number or a date

The values of a query string are text. Text that isn't a number, compared with a number column, is `0` on MySQL and MariaDB, and so is an empty one. So a filter without a value finds every row:

<!-- doc-test: only mysql -->

```js
// The query string of a request: ?minScore=
const filter = { minScore: '' };

// Every review, as every score is at least 0.
const unfiltered = await Review.query().where('score', '>=', filter.minScore);
```

<!-- doc-test: run
if (typeof unfiltered !== 'undefined') {
  assert.ok(unfiltered.length > 0);
  assert.equal(unfiltered.length, await Review.query().whereNotNull('score').resultSize());
}
-->

**In a delete, it deletes every row.** What `where(column, '>=', text)` does on each database, when the text isn't a number or a date:

| Database | A number column | A date column |
| --- | --- | --- |
| MySQL | The text is `0`. A find runs. A patch and a delete run for an empty text, and throw for another one | Throws |
| MariaDB | The text is `0`. A find and a delete run, a patch throws | The text is before every date. A find and a delete run, a patch throws |
| PostgreSQL | Throws | Throws |
| SQLite | The text is after every number, so `<` matches every row instead | The same, for the dates that knex stores, which are numbers |

So convert what a request sends, and check it, before the query:

```js
function toNumber(text) {
  const number = Number(text);

  if (typeof text !== 'string' || text.trim() === '' || !Number.isFinite(number)) {
    throw new Error('the filter must be a number');
  }

  return number;
}

function toDate(text) {
  const date = new Date(text);

  if (typeof text !== 'string' || Number.isNaN(date.getTime())) {
    throw new Error('the filter must be a date');
  }

  return date;
}

const good = await Review.query().where('score', '>=', toNumber('8'));
```

<!-- doc-test: run
assert.ok(good.every((review) => review.score >= 8));
for (const text of ['', ' ', 'oops', '5abc', 'Infinity', undefined, ['8']]) {
  assert.throws(() => toNumber(text), /must be a number/);
}
for (const text of ['', ' ', 'oops', '2024-13-45', undefined, ['2024-01-02']]) {
  assert.throws(() => toDate(text), /must be a date/);
}
assert.equal(toDate('2024-01-02').toISOString(), '2024-01-02T00:00:00.000Z');
-->

A schema of the route does the same, if it converts the query string.

## Names are quoted

A name is written into the SQL, quoted for the database. The quotes keep it a name, so it can't end the statement, but any name works, even one that you didn't mean to expose:

```js
// select `movies`.* from `movies` order by `x'; drop table movies; --` asc
const sorted = sql(Movie.query().orderBy(title));
```

<!-- doc-test: run
assert.deepEqual(sorted.bindings, []);
assert.ok(sorted.sql.includes(title));
assert.match(sorted.sql, /order by [`"]x'; drop table movies; --[`"] asc$/);
-->

So a column from a request goes through a list of the columns that it may name:

```js
const sorts = { title: 'movies.title', releaseYear: 'movies.releaseYear' };

function sortBy(query, name) {
  if (!Object.hasOwn(sorts, name)) {
    throw new Error(`can't sort by ${name}`);
  }

  return query.orderBy(sorts[name]);
}
```

<!-- doc-test: throws: can't sort by budget -->

```js
sql(sortBy(Movie.query(), 'budget'));
```

## Operators, directions and types are checked

An operator that knex doesn't know throws when the query is built, a direction that isn't `desc` is `asc`, and `castTo()` takes only a type name:

<!-- doc-test: throws: The operator "or 1=1 --" is not permitted -->

```js
sql(Movie.query().where('title', 'or 1=1 --', 1));
```

```js
// select `movies`.* from `movies` order by `title` asc
const direction = sql(Movie.query().orderBy('title', 'desc; drop table movies'));
```

<!-- doc-test: run
assert.match(direction.sql, /order by [`"]title[`"] asc$/);
-->

<!-- doc-test: throws: is not an SQL type name -->

```js
sql(Movie.query().select(ref('title').castTo('text) or 1=1 --')));
```

## Names that objection looks up

A modifier name and a relation expression are looked up in the model, and never written as SQL. An unknown one throws, so a request that names one only reaches what the model has. Use [allowGraph()](/api/query-builder/eager-methods.md#allowgraph) to limit the relations of a request to the ones it may load:

<!-- doc-test: throws: Unable to determine modify function -->

```js
sql(Movie.query().modify('drop table movies'));
```

<!-- doc-test: throws: Invalid relation expression -->

```js
sql(Movie.query().withGraphFetched("x'; drop table movies; --"));
```

Take the expression of a request as text, like `withGraphFetched(String(include))`. In the object notation, `$modify` can hold the values of a `where()`, so a client that sends JSON could filter an allowed relation by a column that it can't see:

<!-- doc-test: throws: unknown relation "object" -->

```js
// The body of a request. As text, it's '[object Object]'.
const include = { actors: { $modify: { contact: 'a guess' } } };

sql(Movie.query().allowGraph('actors').withGraphFetched(String(include)));
```

A text can only name modifiers of your models. It can name any of them, as `allowGraph()` checks the relations and not their modifiers.

## Counts

`limit()`, `offset()`, `page()` and `range()` bind their numbers. A value that isn't a count throws, so a page that a request sends as `'abc'` can't remove the limit:

```js
// select `movies`.* from `movies` limit ? offset ?
const page = sql(Movie.query().page('2', '10'));
```

<!-- doc-test: run
assert.deepEqual(page.bindings, [10, 20]);
-->

<!-- doc-test: throws: page(): the page and the page size must be non-negative integers -->

```js
sql(Movie.query().page('abc', 10));
```

## Raw SQL

`raw()`, `whereRaw()` and the other raw methods write their SQL as it is. Build it from your code only, and pass what comes from a request as a `?` binding, or as a `??` name that you checked:

```js
const year = '2010';

// select `movies`.* from `movies` where `releaseYear` > ?
const raw = sql(Movie.query().whereRaw('?? > ?', ['releaseYear', year]));
```

<!-- doc-test: run
assert.deepEqual(raw.bindings, [year]);
-->
