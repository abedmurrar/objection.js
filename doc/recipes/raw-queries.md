# Raw queries

To mix raw SQL with queries, use the [raw](/api/objection/#raw) function from the main module. [raw](/api/objection/#raw) works just like the [knex's raw method](https://knexjs.org/guide/raw.html) but in addition, supports objection queries, [raw](/api/objection/#raw), [ref](/api/objection/#ref), [val](/api/objection/#val) and all other objection types. You can also use [knex.raw()](https://knexjs.org/guide/raw.html).

[raw](/api/objection/#raw) is handy when you want to mix SQL in objection queries, but if you want to fire off a completely custom query, you need to use [knex.raw](https://knexjs.org/guide/raw.html).

There are also some helper methods such as [whereRaw](/api/query-builder/find-methods.html#whereraw) in the [QueryBuilder](/api/query-builder/).

## Examples

```js
const { raw } = require('objection');
const minutesToAdd = 10;

await Movie.query().findById(1).patch({
  runtimeMinutes: raw('?? + ?', ['runtimeMinutes', minutesToAdd]),
});
```

Comparisons, conditions and arithmetic like this don't need raw SQL. `ref()`, `val()`, `fn()` and `raw()` have [expression methods](/fork/expressions.md) such as `eq()`, `gt()`, `and()` and `plus()`:

```js
const { ref } = require('objection');
const minutesToAdd = 10;

// update "movies" set "runtimeMinutes" = ("runtimeMinutes" + 10) where "movies"."id" = 1
await Movie.query().findById(1).patch({
  runtimeMinutes: ref('runtimeMinutes').plus(minutesToAdd),
});
```

<!-- doc-test: only postgres sqlite -->

```js
const { raw } = require('objection');

const runtimes = await Movie.query()
  .select(raw('coalesce(sum(??), 0)', 'runtimeMinutes').as('totalMinutes'))
  .where(raw('upper(??)', 'title'), 'THE LONG NIGHT')
  .orderBy(raw('random()'));

console.log(runtimes[0].totalMinutes);
```

`random()` is the function of postgres and SQLite: MySQL calls it `rand()`.

Also see the [fn](/api/objection/#fn) helper for calling SQL functions. The following example is equivalent to the previous one.

<!-- doc-test: only postgres sqlite -->

```js
const { fn, ref } = require('objection');

const runtimes = await Movie.query()
  .select(fn.coalesce(fn.sum(ref('runtimeMinutes')), 0).as('totalMinutes'))
  .where(fn.upper(ref('title')), 'THE LONG NIGHT')
  .orderBy(fn('random'));

console.log(runtimes[0].totalMinutes);
```

Binding arguments can be other [raw](/api/objection/#raw) instances, [QueryBuilders](/api/query-builder/) or pretty much anything you can think of.

<!-- doc-test: only postgres -->

```js
const { raw, ref } = require('objection');

const people = await Person
  .query()
  .alias('p')
  .select(raw('array(?)', [
    Person.query()
      .select('id')
      .where('mentorId', ref('p.id'))
  ]).as('menteeIds'));

console.log('mentee identifiers:', people[0].menteeIds);
```

`array()` is postgres. On MySQL, `json_arrayagg()` makes a JSON array of the ids.

Completely custom raw query using knex:

```js
const knex = Person.knex();
await knex.raw('SELECT 1');
```
