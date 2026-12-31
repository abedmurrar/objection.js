# Syncing a relation with upsertGraph()

A form or an API often sends the whole list of a relation, like the cast of a movie, and the database should end up with that list: new actors added, the ones left out removed, and the character names updated. [upsertGraph()](/api/query-builder/mutate-methods.html#upsertgraph) does it in one call. The examples use the `actors` relation of the [example schema](/guide/example-schema.md), a many-to-many relation through `movie_actors`, with its extra columns `characterName` and `billingOrder`.

## The options to use

```js
await Movie.query().upsertGraph(
  {
    id: 1,
    actors: [
      // Already in the cast: its character name and billing order are updated.
      { id: 2, characterName: 'Jonah Vale', billingOrder: 1 },
      // An existing person, added to the cast.
      { id: 4, characterName: 'The Captain', billingOrder: 2 },
      // A new person, inserted and added to the cast.
      { name: 'Rosa Lind', characterName: 'Ines', billingOrder: 3 },
    ],
  },
  { relate: true, unrelate: true },
);
```

The graph lists every actor of the movie. Before it, movie 1 had Sam Reed (2) as Jonah and Lia Park (3) as Mara. After it:

- Sam Reed is Jonah Vale: the extra columns of the join row are patched.
- Omar Hale (4) is in the cast: `relate: true` relates an existing row that the graph gives with its id, instead of throwing because the movie doesn't have it.
- Rosa Lind is a new person, related to the movie with her character.
- Lia Park left the cast: `unrelate: true` deletes her join row, and keeps her in `people`.

Without `unrelate: true`, the actors that the list leaves out are **deleted**, not only removed from the movie: Lia Park would be gone from `people`, and from the other movies she acts in, or the delete fails on their foreign keys. For a relation to rows that other rows share, like people, always pass `unrelate: true`. Deleting what the list leaves out is right for rows that belong to the owner alone, like the reviews of a movie.

## Changing only some rows

To add, update or remove a few actors without sending the whole cast, turn off what happens to the rows that the list leaves out, and mark the ones to remove with `'#unrelate': true` or `'#delete': true`:

```js
await Movie.query().upsertGraph(
  {
    id: 1,
    actors: [
      { id: 3, '#unrelate': true },
      { id: 5, characterName: 'Kit', billingOrder: 4 },
    ],
  },
  { relate: true, noDelete: true, noUnrelate: true },
);
```

The other actors of the movie stay as they are. A marker only acts on a row that the relation holds, so sending the same graph twice is safe. See [deleting or unrelating one row](/guide/query-examples.html#deleting-or-unrelating-one-row).

## Strict mode catches what isn't written

Since 5.0, `upsertGraph()` throws before it writes anything when a part of the graph wouldn't be written. In 4.x those parts were skipped without a word. A new person with `noInsert` is a `ValidationError` of type `InvalidGraph`, which a graph from a client can cause:

```js
try {
  await Movie.query().upsertGraph(
    { id: 1, actors: [{ id: 2 }, { name: 'Rosa Lind' }] },
    { relate: true, unrelate: true, noInsert: true },
  );
} catch (err) {
  console.log(err.type); // InvalidGraph
  console.log(err.message); // the model at actors.1 isn't written in strict mode: noInsert turns off its insert
}
```

A misspelled option, like `unrelat: true`, is an `Error`: a mistake in the code, not in the graph.

See [strict graph writes](/guide/query-examples.html#strict-graph-writes).

## In a transaction

`upsertGraph()` runs several queries: it reads the current cast, then inserts, patches, relates and unrelates. Run it in a transaction so that a failure leaves the cast as it was:

```js
await Movie.transaction(async (trx) => {
  await Movie.query(trx).upsertGraph(
    { id: 2, actors: [{ id: 3, characterName: 'Elsa', billingOrder: 1 }] },
    { relate: true, unrelate: true },
  );
});
```

## Many changed rows

`upsertGraph()` sends an update for each row that changes. `updateBatchSize` updates the rows of a table that change the same columns in one statement:

```js
const reviews = await Movie.relatedQuery('reviews').for(1).select('id', 'score');

// One update for all the reviews of the movie, instead of one for each.
await Movie.query().upsertGraph(
  { id: 1, reviews: reviews.map(({ id, score }) => ({ id, score: score - 1 })) },
  { updateBatchSize: 500 },
);
```

The rows of a many-to-many relation, like the actors above, are updated together too, unless the graph gives them a value for the join table, like `characterName`: such an actor gets an update of its own, next to the one of its join row.

Leave it out when a unique key covers values that move between the rows, like the position in a list, and when the model has update hooks, which make it update one row at a time anyway. See [the batch size of graph updates](/fork/mysql.md#the-batch-size-of-graph-updates).

## Graphs from user input

A graph that a client sends can name relations you didn't mean to let it write, like `director` or `reviews`. Limit what it can reach with [allowGraph()](/api/query-builder/eager-methods.html#allowgraph):

<!-- doc-test: run
const graphFromTheRequest = { id: 1, actors: [{ id: 2 }, { name: 'Rosa Lind', characterName: 'Ines' }] };
-->

::: code-group

```js [String]
await Movie.query()
  .allowGraph('actors')
  .upsertGraph(graphFromTheRequest, { relate: true, unrelate: true });
```

```js [Object]
await Movie.query()
  .allowGraph({ actors: true })
  .upsertGraph(graphFromTheRequest, { relate: true, unrelate: true });
```

:::

A graph with any other relation throws before anything is written.

Think of the relations that lead back up too, not only of those that go down. The people in `actors` have relations of their own, and `actedIn` leads from an actor to all of their movies. Without `allowGraph()`, this graph for movie 1 also renames movie 3, which the actor plays in too. With it, it throws:

<!-- doc-test: run
{
  const graph = { id: 1, actors: [{ id: 2, actedIn: [{ id: 1 }, { id: 3, title: 'Renamed' }] }] };
  await Movie.query().upsertGraph(graph, { relate: true, unrelate: true });
  const { title } = await Movie.query().findById(3);
  if (title !== 'Renamed') throw new Error(`the graph should reach movie 3: ${title}`);
}
-->
<!-- doc-test: throws: trying to upsert an unallowed relation -->

```js
await Movie.query()
  .allowGraph('actors')
  .upsertGraph(
    { id: 1, actors: [{ id: 2, actedIn: [{ id: 1 }, { id: 3, title: 'Renamed' }] }] },
    { relate: true, unrelate: true }
  );
```

[insertGraph()](/api/query-builder/mutate-methods.html#insertgraph) inserts the rows that such a relation names, so limit it too.
