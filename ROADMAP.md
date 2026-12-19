# Roadmap

What is planned for `@abedmurrar/objection`, in the order it will be worked on inside each section. Written on 2026-12-05, updated for 4.12.0 and 5.0.0-beta.0.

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

- [#124](https://github.com/abedmurrar/objection.js/pull/124): 5.0, on the `release/5.0` branch. Published as `5.0.0-beta.0` on the `next` dist-tag. Since then the branch also groups the id condition of `findById()` (fix 5) and throws in `insertGraph()` for new models below related models (5.0 item 10).

## Optimizations

The goal is the fastest ORM on Node.js. Where the time of a small query goes today, from a CPU profile of `findById()` against a mocked database on 4.9.8:

| Share | Where |
| --- | --- |
| 35% | knex building the SQL |
| 34% | objection, spread thin: its largest single function is 3.3% |
| 11% | `JSON.parse` of the two JSON columns of the row |
| 20% | the benchmark harness, Node.js, garbage collection |

So there is no hot spot of our own left in small queries. The large gain that remained was not building the same SQL again, which `static useSqlCache` (alpha, 4.12.0) does for plain queries; see [the SQL cache](doc/fork/performance.md#the-sql-cache).

| # | Item | Size | Checked | Notes |
| --- | --- | --- | --- | --- |
| 4 | `[ ]` **Parse JSON columns once.** When the driver already parsed a JSON column, or the model is read again, skip the second parse. | medium | idea, from [dito #205](https://github.com/ditojs/objection/issues/205) | Changes what a string in a JSON column becomes, so it may belong in 5.0. Measure first. |
| 5 | `[x]` **Eager loading with a limit per parent** (`limitPerParent`): the first N children of every parent in one query, with a window function, instead of all children. | medium | shipped in 4.14.0 | The 3 largest of 500 items for each of 100 owners took 52 ms instead of 95 ms on MySQL 8.4, and 49 ms instead of 149 ms on Postgres. |
| 6 | `[~]` **Large eager loads**: profile `withGraphFetched()` of 10,000 parents with two levels, for memory and time. | medium | in a PR | Profiled on MySQL: objection adds about 100 ms to knex's 165 ms for 100,000 models. Matching the related rows to their owners was the largest part, and uses number keys since 4.14.1, which also collects the owner ids without an array for each owner. The garbage collector took 25% of the busy time. The largest allocation, an `Object.keys()` array for each row, is gone in a PR. In another PR, the models of a `ManyToManyRelation` keep their fast properties: they were created with the join column selected for the owner key, and deleting it made them dictionaries, whose property reads were 4 to 5 times slower. The benchmark is still skipped (`tests/integration/withGraph.js`, "big data"). |

Tried and dropped, so they aren't tried again:

- **Skipping the tracing check when nobody listens.** Measured on 2026-12-02: between −0.5% and +0.1%, no gain.
- **Folding `first()` into `findById()`.** It would change what `builder.has('first')` and `clear('first')` do on `findById()` queries.
- **A cache of hook masks per class.** It cost more than it saved on queries with few operation classes.

## Fixes

Bugs that a script reproduced on the fork in the review of the upstream and dito issues (2026-11-18), and that haven't shipped. The numbers stay as they were.

| # | Item | Size | Checked | Notes |
| --- | --- | --- | --- | --- |
| 1 | `[~]` **Graph writes run in the wrong order**: an insert runs before the patch of a key it depends on. | large | reproduced ([dito #428](https://github.com/ditojs/objection/issues/428), [#491](https://github.com/ditojs/objection/issues/491)) | Part one shipped in 4.12.4 (#129), and moves onto `NOT NULL` keys with `unrelate` in 4.12.11. Since then, 4.12.12 to 4.12.21 and the stack #159, #160, #155 and #164 fix the moves between `HasOneRelation` slots, the keys of a row in two places, and the relates of a new owner, and 4.14.6 (#170, #171, #174, #185) the keys read through a related or `#ref` model, each with tests in `tests/integration/misc/upsertGraphOrder.js` and `graphKeyOrder.js`. The rows that a `HasManyRelation` keeps below a row now move with it when its `BelongsToOneRelation` moves it, and a row that lists itself in its own relation is tested. The last two known cases are in a PR: a kept row that reads a key which another place of its row relates to a new owner, and the kept rows below a row that its `BelongsToOneRelation` moves under `noUpdate`. In both, the kept rows stayed with the replaced owner, which the upsert deleted, with them through `ON DELETE CASCADE`. We fix these in the fork's own graph code, one reproduced case at a time; other forks' rewrites are a reference, not the plan. |
| 3 | `[~]` **Smaller graph bugs**: dito #473. | medium | in a PR | #220 shipped in 4.12.2, #311 in 4.12.8, #217 as a warning in 4.12.9 (a throw in 5.0), #356 in 4.12.7, the id paths that collide (40248f49) in 4.12.6. #473 crashed after the first write when `relate` gave a model by a key that isn't its id: fixed in a PR with our own design, which also covers many-to-many. |

Shipped on 2026-12-19: fix 2, the extra `$beforeUpdate()` (4.12.1); fix 4, field expressions with `pickJsonSchemaProperties` (4.12.10); fix 6, the error for long `withGraphJoined()` aliases says to use `minimize: true` (4.12.3), as the fork already threw instead of letting the database cut them; fix 7, a warning for owner models without the join property (4.12.5). Fix 5, the grouped `findById()`, changes SQL, so it's on the 5.0 branch.

Known and left as they are, the same as upstream:

- A custom query builder method that reads `tableRefFor()` right after the static `relatedQuery()` gets the table name, not the alias, because the alias depends on the later `for()`.
- `upsertGraph()` counts as a find query, so `$afterFind` runs on its results.
- Deleting related rows of a many-to-many relation leaves the join rows to the cascades of the database.

## Features

| # | Item | Size | Checked | Notes |
| --- | --- | --- | --- | --- |
| 1 | `[~]` **Strict graph mode** for `insertGraph()` and `upsertGraph()`: `strict: true` throws instead of skipping what the graph doesn't write: models that no option writes, unknown options, and relation paths that name no relation. | medium | in review ([#165](https://github.com/abedmurrar/objection.js/pull/165)) | Our own design: one opt-in option that changes no writes. The idea came up in dito ([#429](https://github.com/ditojs/objection/issues/429)). Next, if users ask: strictness per relation. |
| 2 | `[ ]` **`#unrelate` and `#delete` markers** in an upsert graph: say per row what happens to it, instead of by the options for the whole graph. | medium | idea, in dito | |
| 3 | `[~]` **`joinRelated()` with a modifier on the `ON` clause**, so a left join can filter the related rows without dropping the parents. | medium | in a PR | Built as the `on` option, keyed by the alias of the joined table, rather than as a modifier: a modifier filters the related table in a subquery, which cannot refer to the owner. |

## Typings

The public types are hand-written in `typings/`, with a check that fails when they and the code drift apart. Since #142, the check also compares the keys of the option types. Argument types and overloads are left to the compile tests in `tests/ts`.

The type of `toJSON()` is in [5.0](#50-breaking-changes).

## Tests and tooling

| # | Item | Size | Notes |
| --- | --- | --- | --- |
| 1 | `[ ]` **Set npm's publishing access** to "Require two-factor authentication and disallow bypass 2fa tokens". Releases use trusted publishing since 4.9.7, and the `NPM_TOKEN` secret is deleted. | small | The owner's step, in the npm settings. |

## 5.0: breaking changes

Collected until there are enough for a major release. Each needs a migration note in [doc/release-notes/migration.md](doc/release-notes/migration.md). The items marked `[~]` are on the `release/5.0` branch ([#124](https://github.com/abedmurrar/objection.js/pull/124)) and in `5.0.0-beta.0`, published on the `next` dist-tag.

| # | Item | Why it breaks |
| --- | --- | --- |
| 1 | `[~]` **Graph writes validate with relations.** Today `insertGraph()` and `upsertGraph()` validate a copy of each model without its relations, and `insert()` validates with them. Promised for 5.0 in the validation guide. | Validators that look at relations start to see them in graph writes. |
| 2 | `[~]` **`snakeCaseMappers({ preserveJsonKeys })` defaults to `true`**, so the keys inside JSON columns are left alone. Enable the skipped test "update with json references" in `tests/integration/snakeCase.js` with it. | Apps whose JSON columns have snake_case keys written through field expressions. |
| 3 | `[~]` **The type of `toJSON()`** becomes a recursive JSON type: related models are plain objects, and `this.toJSON().name` works inside a model's own methods. ([Vincit #2380](https://github.com/Vincit/objection.js/issues/2380), [#1861](https://github.com/Vincit/objection.js/issues/1861)) | Code that passes `toJSON()` where a `ModelObject<T>` is expected stops compiling. |
| 4 | `[ ]` **Strict graph mode becomes the default.** | Graphs that relied on ignored nodes throw. |
| 5 | `[~]` **Remove public but undocumented code**: `QueryBuilder.graphModifiersAtPath`, `toSql` and `findLastOperation`; the `AllSelector`, `OnSelector` and `OrderBySelector` getters; `QueryBuilderOperation.hasHook` and `hasOnAdd`; the `camelCaseKeys`, `snakeCaseKeys` and `knexIdentifierMappers` exports; `Model.getDefaultGraphOptions`, `getRelatedFindQueryMutates` and `getRelatedInsertQueryMutates`. | Code that calls them. |
| 6 | `[~]` **`traverseAsync()` resolves nothing**, as its typings say. Today it resolves an array. | JavaScript callers that read the array. |
| 7 | `[~]` **`Model.ModifierNotFoundError`** becomes a documented, typed class to check with `instanceof`. | Additive, but it changes what the drift check treats as internal. |
| 8 | `[~]` **A duplicate relation in a relation expression throws**, like `[a, a.b]` where `a.b` belongs inside `a.[b]`. Today the parser only prints a `console.warn`, which still says it "will cause an error in objection 2.0"; the code that throws is there but commented out (`src/queryBuilder/parsers/relationExpressionParser.pegjs`). Enable the skipped test in `tests/integration/withGraph.js` with it. | Expressions that load with a warning today fail with a `ValidationError`. |
| 9 | `[ ]` **Fixes that change SQL or parsed values**, if they can't be made opt-in: parsing JSON columns once (optimization 4), grouped `findById()` conditions (fix 5). | The generated SQL or the returned values change. |
| 10 | `[~]` **`insertGraph()` throws for new models below related models**, a `ValidationError` of type `InvalidGraph` naming their data path. 4.x drops them with a warning. Models with ids below related models are still ignored. (dito 198925df, [dito #217](https://github.com/ditojs/objection/issues/217)) | Graphs that relied on the dropped models throw. |

## Order of work

What gets picked next, across the sections, when nothing else is asked for:

1. The SQL cache out of alpha: the whole integration suite runs with it on in CI (#166), patches by id (#167), then numbers on MySQL and postgres.
2. Feature 1, strict graph mode (#165), then 5.0 item 4 on top of it.
3. The rest of fix 1, one reproduced case at a time, with our own tests.
4. 5.0: feedback on the beta, then `5.0.0` on `latest`.
