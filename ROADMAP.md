# Roadmap

What is planned for `@abedmurrar/objection`, in the order it will be worked on inside each section. Written on 2026-12-05, updated for 5.0.0.

What already shipped is in the [changelog](doc/release-notes/changelog.md).

## Rules for every item

- **One item, one pull request.** A change to `src/` gets a release when it merges: a patch for a fix or a speed-up, a minor for a feature.
- **Nothing merges without clean CI.** That includes the full suites on Postgres, MySQL, MariaDB and SQLite, the typings, and the `compare-with-main` instruction count, where no scenario may be more than 1% worse.
- **Speed never weakens security.** Bindings, escaping and the security tests stay as they are. A risky speed-up is opt-in.
- **MySQL and MariaDB come first.** The other databases keep working and stay tested.
- **Each fix has a test that fails without it.** Each feature updates the docs and the changelog.
- **Ported work is credited**, in the commit and in [doc/fork/dito.md](doc/fork/dito.md).

How to read the marks:

- `[ ]` planned, `[~]` in a pull request, `[x]` shipped (then it moves to the changelog and leaves this file).
- **Size** is small (a day or less), medium (a few days) or large (a week or more).
- **Checked** says how sure the item is: "reproduced" means a script showed it on the fork, "measured" means there are numbers, "idea" means neither yet.

## In review

None.

## Optimizations

The goal is the fastest ORM on Node.js. Where the time of a small query goes today, from a CPU profile of `findById()` against a mocked database on 4.9.8:

| Share | Where |
| --- | --- |
| 35% | knex building the SQL |
| 34% | objection, spread thin: its largest single function is 3.3% |
| 11% | `JSON.parse` of the two JSON columns of the row |
| 20% | the benchmark harness, Node.js, garbage collection |

So there is no hot spot of our own left in small queries. The large gain that remained was not building the same SQL again, which `static useSqlCache` (4.12.0) does for plain queries; see [the SQL cache](doc/fork/performance.md#the-sql-cache).

None open. Optimization 4, parsing JSON columns once, shipped in 5.0.0.

Tried and dropped, so they aren't tried again:

- **Skipping the tracing check when nobody listens.** Measured on 2026-12-02: between −0.5% and +0.1%, no gain.
- **Folding `first()` into `findById()`.** It would change what `builder.has('first')` and `clear('first')` do on `findById()` queries.
- **A cache of hook masks per class.** It cost more than it saved on queries with few operation classes.

## Fixes

Bugs that a script reproduced on the fork in the review of the upstream and dito issues (2026-11-18), or later, and that haven't shipped. The numbers stay as they were.

| # | Item | Size | Checked | Notes |
| --- | --- | --- | --- | --- |
| 8 | `[ ]` **A patch with `joinRelated()` can't read the joined columns on Postgres and SQLite.** `Person.query().joinRelated('actedIn').where('actedIn.title', 'The Long Night').patch({ mentorId: ref('actedIn.directorId') })` builds `update "people" set "mentorId" = "actedIn"."directorId" where "people"."id" in (select ... inner join "movies" as "actedIn" ...)`: the joins are in the subquery, so the `set` names a table that isn't there, and Postgres fails with `missing FROM-clause entry for table "actedIn"` (SQLite: `no such column`). MySQL builds `update ... inner join ... set` and works. Postgres and SQLite 3.33+ have `update ... from` for this; or throw a clear error that says so. | medium | reproduced | Found while rewriting the docs on 2026-12-21. Filtering by the joined columns already works on every database; only reading them in the values of the patch fails. |

Shipped on 2026-12-20: fix 1, graph writes in the wrong order. It shipped one reproduced case at a time from 4.12.4 (#129) to 4.14.6, and its last two known cases, the rows that a `HasManyRelation` keeps below a row that moves to a new owner, in 4.16.2 (#195). A new case gets a row of its own.

Shipped on 2026-12-19: fix 2, the extra `$beforeUpdate()` (4.12.1); fix 4, field expressions with `pickJsonSchemaProperties` (4.12.10); fix 6, the error for long `withGraphJoined()` aliases says to use `minimize: true` (4.12.3), as the fork already threw instead of letting the database cut them; fix 7, a warning for owner models without the join property (4.12.5). Fix 5, the grouped `findById()`, changes SQL, so it's on the 5.0 branch.

Known and left as they are, the same as upstream:

- A custom query builder method that reads `tableRefFor()` right after the static `relatedQuery()` gets the table name, not the alias, because the alias depends on the later `for()`.
- `upsertGraph()` counts as a find query, so `$afterFind` runs on its results.
- Deleting related rows of a many-to-many relation leaves the join rows to the cascades of the database.

## Features

None planned. Feature 2, the `#delete` and `#unrelate` markers of an upsert graph, shipped in 4.17.0 (#198).

## Typings

The public types are hand-written in `typings/`, with a check that fails when they and the code drift apart. Since #142, the check also compares the keys of the option types. Argument types and overloads are left to the compile tests in `tests/ts`.

The type of `toJSON()` became recursive in 5.0.0.

## Tests and tooling

| # | Item | Size | Notes |
| --- | --- | --- | --- |
| 1 | `[ ]` **Set npm's publishing access** to "Require two-factor authentication and disallow bypass 2fa tokens". Releases use trusted publishing since 4.9.7, and the `NPM_TOKEN` secret is deleted. | small | The owner's step, in the npm settings. |

## Docs

| # | Item | Size | Checked | Notes |
| --- | --- | --- | --- | --- |
| 1 | `[ ]` **One schema for every example.** The examples use `Person` 872 times in 48 of the 66 pages, with `Animal`, `Pet` and `Toy` beside it and movies only as a side relation, each page with its own columns. Rewrite every example in the guide, the API reference, the recipes, the README and the five projects in `examples/` (`minimal`, `koa`, `koa-ts`, `plugin`, `plugin-with-options`, which no CI job runs today) with the movie schema below, so a reader learns one set of tables and every relation type shows up on it. | large | counted | The schema and its models go on one page that the others link to. A test runs that page's migration and models on SQLite, MySQL and Postgres, so they can't drift from the code. |
| 2 | `[ ]` **The recipes are right for 5.0, and there are more of them.** Check each of the 25 recipes against 5.0 by running its code, and fix what's wrong: 5.0 removed `skipUndefined()` and `toSql()`, made `preserveJsonKeys` and strict graph writes the default, and throws for a relation named twice in an expression, so a recipe written for 4.x may no longer run or may say the wrong default (the snake-case recipe mentions `preserveJsonKeys`). Then add recipes for what the fork added and nobody would find: the SQL cache (`useSqlCache`, what it caches and what it saves on MySQL), the top rows per parent with `limitPerParent()` (the three latest reviews of each movie), syncing a movie's cast with `upsertGraph()`, strict mode and the `#delete` and `#unrelate` markers, inserting large graphs with `insertBatchSize`, JSON columns that hold strings, and testing the SQL of a query with `toKnexQuery().toSQL()`. And a tips page of what is easy to miss: `throwIfNotFound()`, `allowGraph()` for graphs from user input, counts of related rows with `relatedQuery()` in a `select()`, `minimize: true` for long join aliases, `castTo()`, and what MySQL and MariaDB need that other databases don't (no `returning()`, `delete()` with `orderBy()` and `limit()`). | medium | idea | After item 1, so the recipes are written on the movie schema once. The test of item 1 runs each recipe's code, so a recipe that stops working fails CI. |

The schema of item 1. One `people` table holds the actors, directors and producers: the same person can act in one movie and direct another, and the docs can show several relations to one table, like the aliases of `withGraphJoined('[actors, director]')`.

| Table | Columns |
| --- | --- |
| `people` | `id`, `name`, `birthDate`, `mentorId` (a person, nullable), `awards` (JSON array), `contact` (JSON object: `email`, `phone`) |
| `studios` | `id`, `name`, `country` |
| `movies` | `id`, `title`, `releaseYear`, `runtimeMinutes`, `studioId`, `directorId` (a person), `metadata` (JSON object: `budget`, `boxOffice`, `genres`) |
| `movie_actors` | `movieId`, `personId` (together the primary key), `characterName`, `billingOrder` |
| `movie_producers` | `movieId`, `personId` (together the primary key), `credit` (`'producer'` or `'executive producer'`) |
| `reviews` | `id`, `movieId`, `score` (1 to 10), `body`, `createdAt` |
| `posters` | `id`, `movieId` (unique), `url` |
| `agencies` | `id`, `name` |
| `representations` | `personId` (unique), `agencyId` |

| Relation | Type | Through |
| --- | --- | --- |
| `Movie.director`, and `Person.directedMovies` back | `BelongsToOneRelation`, `HasManyRelation` | `movies.directorId` |
| `Movie.actors`, and `Person.actedIn` back | `ManyToManyRelation`, with `characterName` and `billingOrder` as extras | `movie_actors` |
| `Movie.producers`, and `Person.producedMovies` back | `ManyToManyRelation`, with `credit` as an extra | `movie_producers` |
| `Movie.studio`, and `Studio.movies` back | `BelongsToOneRelation`, `HasManyRelation` | `movies.studioId` |
| `Movie.reviews`, and `Review.movie` back | `HasManyRelation`, `BelongsToOneRelation` | `reviews.movieId` |
| `Movie.poster` | `HasOneRelation` | `posters.movieId` |
| `Person.agency` | `HasOneThroughRelation` | `representations` |
| `Person.mentor`, and `Person.mentees` back | `BelongsToOneRelation`, `HasManyRelation` to the same table, for recursive graphs like `mentees.^` | `people.mentorId` |

What today's examples become: `Person` stays `Person`; its `pets` (has many) become `directedMovies` or `reviews`; its `children` and `parent` become `mentees` and `mentor`; its `movies` become `actedIn`; `Animal` and `Toy` go.

## Order of work

What gets picked next, across the sections, when nothing else is asked for:

1. Docs item 1, one schema for every example.
2. Fix 8, a patch with `joinRelated()` that reads the joined columns.
3. Docs item 2, the recipes checked for 5.0 and new ones.
4. Tests and tooling item 1, npm's publishing access: the owner's step.
