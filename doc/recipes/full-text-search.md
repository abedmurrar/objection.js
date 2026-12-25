# Full-text search

`where('body', 'like', '%ship%')` reads every row, finds `relationship`, and doesn't find `ships` when the search is `ship`. Full-text search keeps an index of the words of a column instead, and finds the rows that have a word. Each database does it its own way:

| | MySQL and MariaDB | PostgreSQL | SQLite |
| --- | --- | --- | --- |
| The index | a `FULLTEXT` index | a `tsvector` column with a GIN index | an FTS5 table |
| The search | [fn.match()](/fork/mysql.md#fn-helpers-for-mysql-functions) | `@@ websearch_to_tsquery()` | `match` |
| `ships` for `ship` | not found, `ship*` in boolean mode finds it | found, with `'english'` | found, with `tokenize='porter'` |
| What a user types | taken in natural language mode, can throw in boolean mode | always taken | throws on `-` or `"`, unless it's quoted |
| A row written in the same transaction | not found until the commit | found | found |
| Short words | fewer than 3 letters left out, and words like `the` | words like `the` left out | all kept |

The examples use the [example schema](/guide/example-schema.md), and search the `body` of these reviews:

```js
await Review.query().insert([
  { movieId: 1, score: 9, body: 'A space opera with ships and lasers' },
  { movieId: 1, score: 6, body: 'The ship sinks slowly' },
  { movieId: 2, score: 7, body: 'Funny and short, it works' },
  { movieId: 2, score: 8, body: 'Space is big' },
]);
```

<!-- doc-test: run
const assert = require('node:assert/strict');
const bodies = async (query) => (await query).map((review) => review.body).sort();
-->

## MySQL and MariaDB

A `FULLTEXT` index on the columns, in a migration:

<!-- doc-test: only mysql -->

```js
await knex.schema.alterTable('reviews', (table) => {
  table.index(['body'], 'reviews_body_fulltext', 'FULLTEXT');
});
```

[fn.match()](/fork/mysql.md#fn-helpers-for-mysql-functions) writes `MATCH(...) AGAINST(...)`, which is the relevance of a row, 0 for the rows without the words. As a filter, it keeps the others, and as a column, it sorts the best first:

<!-- doc-test: only mysql -->

```js
const search = 'space';

const reviews = await Review.query()
  .select('reviews.*', fn.match(ref('body'), search).as('relevance'))
  .where(fn.match(ref('body'), search))
  .orderBy('relevance', 'desc');
```

<!-- doc-test: run
if (typeof reviews !== 'undefined') {
  assert.deepEqual(await bodies(reviews), ['A space opera with ships and lasers', 'Space is big']);
}
-->

- **Natural language mode**, the default, takes any text. `ships` doesn't find `ship`: the index has whole words.
- **Boolean mode** has operators: `+space -opera` wants `space` and not `opera`, `ship*` finds the words that start with `ship`, and `"space opera"` is a phrase. It throws `ER_PARSE_ERROR` on text like `space-`, `(space` or `+`, so use it for searches the code builds, and natural language mode for what a user types:

<!-- doc-test: only mysql -->

```js
const ships = await Review.query().where(fn.match(ref('body'), 'ship*', { mode: 'boolean' }));
```

<!-- doc-test: run
if (typeof ships !== 'undefined') {
  assert.deepEqual(await bodies(ships), ['A space opera with ships and lasers', 'The ship sinks slowly']);
}
-->

- **The columns of `MATCH()` are the columns of one index**, in any order. `MATCH(title, body)` with an index on `body` alone throws "Can't find FULLTEXT index matching the column list". To search two columns, put them in one index: `table.index(['title', 'body'], 'reviews_text', 'FULLTEXT')`.
- **InnoDB adds a row to the index at the commit.** A search in the transaction that wrote the row doesn't find it. That also goes for tests that roll back each test, as in [Testing against a real database](/recipes/testing-sql.md#against-a-real-database): commit the rows the test searches.
- Words shorter than `innodb_ft_min_token_size`, 3 by default, aren't in the index, and neither are words of its stopword list, like `the`: a search for `it` finds nothing.

## PostgreSQL

A generated `tsvector` column holds the words of the row, and a GIN index finds them:

<!-- doc-test: only postgres -->

```js
await knex.schema.alterTable('reviews', (table) => {
  table.specificType(
    'search',
    "tsvector generated always as (to_tsvector('english', coalesce(body, ''))) stored",
  );
  table.index('search', 'reviews_search_index', 'gin');
});
```

PostgreSQL computes the column and rejects a value for it, "cannot insert a non-DEFAULT value into column", even the one a fetched model sends back on `update()`. List it in [generatedColumns](/api/model/static-properties.md#static-generatedcolumns), which leaves it out of every write:

<!-- doc-test: skip: the class of the example schema, with one more property -->

```js
class Review extends Model {
  static tableName = 'reviews';
  static generatedColumns = ['search'];
}
```

<!-- doc-test: run
Review.generatedColumns = ['search'];
-->

`websearch_to_tsquery()` reads a search the way a search engine does: `space -opera`, `"space opera"`, `space or ship`. It never throws on what a user types, where `to_tsquery()` throws on `space ship`. `ts_rank()` sorts the best first:

<!-- doc-test: only postgres -->

```js
const search = 'ships';
const query = raw("websearch_to_tsquery('english', ?)", [search]);

const ranked = await Review.query()
  .select('id', 'movieId', 'score', 'body', raw('ts_rank(search, ?)', [query]).as('rank'))
  .whereRaw('search @@ ?', [query])
  .orderBy('rank', 'desc');
```

<!-- doc-test: run
if (typeof ranked !== 'undefined') {
  assert.deepEqual(await bodies(ranked), ['A space opera with ships and lasers', 'The ship sinks slowly']);
}
-->

- `'english'` turns words into their stem, so `ships` finds `ship`, and leaves out words like `the` and `it`. The column and the search need the same language.
- The select leaves out `search`, which would come back as a long string of words.

## SQLite

An FTS5 table keeps the index. With `content='reviews'`, it reads the text from `reviews` instead of storing a copy, and three triggers keep it current:

<!-- doc-test: only sqlite -->

```js
await knex.raw(`
  create virtual table reviews_search using fts5(
    body, content='reviews', content_rowid='id', tokenize='porter'
  )
`);

// The rows that are already there.
await knex.raw("insert into reviews_search(reviews_search) values ('rebuild')");

await knex.raw(`
  create trigger reviews_search_insert after insert on reviews begin
    insert into reviews_search(rowid, body) values (new.id, new.body);
  end
`);
await knex.raw(`
  create trigger reviews_search_delete after delete on reviews begin
    insert into reviews_search(reviews_search, rowid, body) values ('delete', old.id, old.body);
  end
`);
await knex.raw(`
  create trigger reviews_search_update after update on reviews begin
    insert into reviews_search(reviews_search, rowid, body) values ('delete', old.id, old.body);
    insert into reviews_search(rowid, body) values (new.id, new.body);
  end
`);
```

A search has its own syntax, which throws "fts5: syntax error" on text like `space-` or `"space`. Quote each word of what a user types, which finds the rows that have all of them. `rank` sorts the best first:

<!-- doc-test: only sqlite -->

```js
function words(text) {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `"${word.replaceAll('"', '""')}"`)
    .join(' ');
}

const found = await Review.query()
  .select('reviews.*')
  .joinRaw('join reviews_search on reviews_search.rowid = reviews.id')
  .whereRaw('reviews_search match ?', [words('ships')])
  .orderByRaw('reviews_search.rank');
```

<!-- doc-test: run
if (typeof found !== 'undefined') {
  assert.deepEqual(await bodies(found), ['A space opera with ships and lasers', 'The ship sinks slowly']);
}
-->

- `tokenize='porter'` turns English words into their stem, so `ships` finds `ship`. Without it, words have to be the same.
- The `sqlite3` and `better-sqlite3` clients both come with FTS5.

## Related recipes

- [Raw queries](/recipes/raw-queries.md): `raw()` and its bindings
- [MySQL functions](/fork/mysql.md#fn-helpers-for-mysql-functions): `fn.match()` and the other helpers
- [Generated columns](/api/model/static-properties.md#static-generatedcolumns)
