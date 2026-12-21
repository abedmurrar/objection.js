# Indexing PostgreSQL JSONB columns

<!-- doc-test: only-page postgres -->

This recipe is about postgres. On MySQL, [`whereJsonOverlaps()`](/fork/mysql.md#wherejsonoverlaps-and-wherejsonnotoverlaps) can use multi-valued indexes.

The examples use the JSONB columns of the [example schema](/guide/example-schema.md): `movies.metadata`, an object with `budget`, `boxOffice`, `genres` and other keys, and `people.contact`, an object with `email` and `phone`.

## Index the expression that objection queries

Objection doesn't compare a JSON column itself, but a field expression of it. `whereJsonSupersetOf('metadata', value)` compiles to `("metadata"#>'{}')::jsonb @> ...`, and `whereJsonSupersetOf('metadata:genres', value)` to `("metadata"#>'{genres}')::jsonb @> ...`. Postgres only uses an index for a query when the index is on the same expression, so index `(metadata #> '{}')`, not `metadata`: a GIN index on the plain column isn't used by these methods.

## GIN indexes

A GIN index is the one that speeds up `whereJsonSupersetOf()`, `whereJsonSubsetOf()`, `whereJsonHasAny()` and `whereJsonHasAll()`. It can take around 30% of the size of the table.

A GIN index on the whole object serves all of them:

```js
await knex.raw("CREATE INDEX movies_metadata_gin ON movies USING GIN ((metadata #> '{}'))");

// Uses movies_metadata_gin.
await Movie.query().whereJsonSupersetOf('metadata', { genres: ['drama'] });
await Movie.query().whereJsonHasAny('metadata', ['budget', 'language']);
```

```sql
select "movies".* from "movies" where ( "metadata"#>'{}' )::jsonb @> '{"genres":["drama"]}'::jsonb
```

The `jsonb_path_ops` operator class makes a smaller and faster index, which only serves the superset operator `@>`, so `whereJsonSupersetOf()` only. Index the path that your queries use:

```js
await knex.raw(
  "CREATE INDEX movies_metadata_genres_gin ON movies USING GIN ((metadata #> '{genres}') jsonb_path_ops)"
);

// Uses movies_metadata_genres_gin.
await Movie.query().whereJsonSupersetOf('metadata:genres', ['drama']);
```

```sql
select "movies".* from "movies" where ( "metadata"#>'{genres}' )::jsonb @> '["drama"]'::jsonb
```

## Expression indexes

A GIN index doesn't serve a comparison of one field, like `where(ref('contact:email').castText(), 'ada@example.com')`. A B-tree index on the field's text does, and it's smaller and faster than a GIN index for that one query:

```js
await knex.raw("CREATE INDEX people_contact_email ON people ((contact #>> '{email}'))");

// Uses people_contact_email.
await Person.query().where(ref('contact:email').castText(), 'ada@example.com');
```

```sql
select "people".* from "people" where CAST("contact"#>>'{email}' AS text) = 'ada@example.com'
```

`castText()` compiles to `#>>`, the text of the field, so the index has to use `#>>` too. Another cast, like `castInt()` for `metadata:budget`, needs an index on the same cast: `((CAST(metadata #>> '{budget}' AS integer)))`.

## Checking that a query uses an index

Run the query with `explain` in `psql`. A small table is scanned whatever its indexes, so turn sequential scans off to see whether an index can be used:

```sql
set enable_seqscan = off;
explain select "movies".* from "movies" where ( "metadata"#>'{genres}' )::jsonb @> '["drama"]'::jsonb;

--  Bitmap Heap Scan on movies
--    Recheck Cond: ((metadata #> '{genres}'::text[]) @> '["drama"]'::jsonb)
--    ->  Bitmap Index Scan on movies_metadata_genres_gin
```

Further reading: [JSON types](https://www.postgresql.org/docs/current/datatype-json.html#JSON-INDEXING) and [GIN indexes](https://www.postgresql.org/docs/current/gin.html) in the postgres manual.
