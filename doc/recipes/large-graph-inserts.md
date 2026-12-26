# Inserting large graphs

[insertGraph()](/api/query-builder/mutate-methods.html#insertgraph) writes the rows of each table of a graph with as few insert statements as it can: one statement for up to 100 rows on Postgres, MySQL, MariaDB and SQLite. For an import of thousands of rows, the number of statements is most of the time it takes, and the `insertBatchSize` option sets it. The examples use the [example schema](/guide/example-schema.md).

## An import

1,000 movies with 5 reviews each are 6,000 rows:

```js
const graph = [];

for (let i = 0; i < 1000; ++i) {
  graph.push({
    title: `Imported ${i}`,
    releaseYear: 2000 + (i % 25),
    reviews: [1, 2, 3, 4, 5].map((n) => ({ score: n * 2, body: `Review ${n}` })),
  });
}

await Movie.transaction(async (trx) => {
  await Movie.query(trx).insertGraph(graph, { insertBatchSize: 500 });
});
```

With the default of 100 rows, that's 10 statements for the movies and 50 for the reviews. With `insertBatchSize: 500`, it's 2 and 10. On SQLite, a graph insert wrote one row per statement before 5.14, 6,000 statements here. Rows that don't have the same columns go in statements of their own there, see [the batch size of graph inserts](/fork/mysql.md#the-batch-size-of-graph-inserts).

Run large inserts in a transaction: a failure in the middle then leaves nothing half written.

## How big a batch can be

objection doesn't check the limits of the database, so keep a batch under them:

- Postgres allows 65,535 bindings in a statement: the rows of a batch times the columns of a row. A movie of 5 columns allows 13,107 rows.
- MySQL and MariaDB limit the size of a statement with `max_allowed_packet`, 64 MB by default on MySQL 8.4.
- SQLite allows 500 rows in a statement: knex writes the rows of an insert as a `select` of each row joined with `union all`, and SQLite allows 500 of them in one query. A larger batch fails with `too many terms in compound SELECT`. It also allows 32,766 bindings, and needs version 3.35 or newer for batches.

The option applies to every table of the graph, and to the join rows of many-to-many relations. It must be a positive integer.

## Without relations

For rows of one table, `insert()` of an array writes them in one statement on Postgres, MySQL, MariaDB and SQLite 3.35+, within the same limits. Split a large array yourself:

```js
const rows = Array.from({ length: 2500 }, (_, i) => ({ title: `Bulk ${i}`, releaseYear: 2024 }));

for (let i = 0; i < rows.length; i += 500) {
  await Movie.query().insert(rows.slice(i, i + 500));
}
```

See [the batch size of graph inserts](/fork/mysql.html#the-batch-size-of-graph-inserts) for the details of the option.
