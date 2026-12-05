# Roadmap

What is planned for `@abedmurrar/objection`, in the order it will be worked on inside each section. Written on 2026-12-05, for 4.9.8.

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

| Item | Release | Pull request |
| --- | --- | --- |
| `[~]` `insertGraph()` and `upsertGraph()` insert rows with a composite id together on MySQL: 50 owners take 1 insert instead of 50 | 4.9.9 | [#111](https://github.com/abedmurrar/objection.js/pull/111) |
| `[~]` MariaDB reads the ids it can't compute with `INSERT ... RETURNING`: batches where only some rows have an id, batches with `onConflict()`, composite ids on MyISAM and Aria | 4.10.0 | [#112](https://github.com/abedmurrar/objection.js/pull/112) |

## Optimizations

The goal is the fastest ORM on Node.js. Where the time of a small query goes today, from a CPU profile of `findById()` against a mocked database on 4.9.8:

| Share | Where |
| --- | --- |
| 35% | knex building the SQL |
| 34% | objection, spread thin: its largest single function is 3.3% |
| 11% | `JSON.parse` of the two JSON columns of the row |
| 20% | the benchmark harness, Node.js, garbage collection |

So there is no hot spot of our own left in small queries. The large gain that remains is not building the same SQL again.

| # | Item | Size | Checked | Notes |
| --- | --- | --- | --- | --- |
| 1 | `[ ]` **SQL compile cache** for plain query shapes (`findById()`, `deleteById()`, one-table finds, patches by id). Alpha, opt-in. | large | measured: SQL building is 35% of `findById()` | Needs a go-ahead, see [Decisions](#decisions-needed). Values never go in the cache key. Only plain shapes: no static hooks, `onBuild`, modifiers, eager loading, joins or `withSchema()`. The cached SQL runs through a small runner of our own, so knex's query events, timeouts and transaction checks have to be kept. |
| 2 | `[ ]` **Rerun the comparison with other ORMs** on real MySQL. The published numbers are from 4.7.0: `findById()` took 164 µs against 120 µs for knex and 97 µs for kysely. | small | measured on 4.7.0 | Docs only. Since then `deleteById()` runs 21% fewer instructions. Shows where we stand before and after item 1. |
| 3 | `[ ]` **A batch size option for graph inserts.** `insertGraph()` and `upsertGraph()` insert at most 100 rows per statement, a fixed number. An option lets large imports use fewer round trips. | small | idea | A minor release. The limit of bindings per statement of each database caps it. |
| 4 | `[ ]` **Parse JSON columns once.** When the driver already parsed a JSON column, or the model is read again, skip the second parse. | medium | idea, from [dito #205](https://github.com/ditojs/objection/issues/205) | Changes what a string in a JSON column becomes, so it may belong in 5.0. Measure first. |
| 5 | `[ ]` **Eager loading with a limit per parent** (`limitPerParent`): the first N children of every parent in one query, with a window function, instead of all children. | medium | idea, in dito | The window ordering helper it needs is already in `src/queryBuilder/operations/windowOrder.ts`. |
| 6 | `[ ]` **Large eager loads**: profile `withGraphFetched()` of 10,000 parents with two levels, for memory and time. | medium | idea | The benchmark for it is skipped today (`tests/integration/withGraph.js`, "big data"). |

Tried and dropped, so they aren't tried again:

- **Skipping the tracing check when nobody listens.** Measured on 2026-12-02: between −0.5% and +0.1%, no gain.
- **Folding `first()` into `findById()`.** It would change what `builder.has('first')` and `clear('first')` do on `findById()` queries.
- **A cache of hook masks per class.** It cost more than it saved on queries with few operation classes.

## Fixes

Bugs that a script reproduced on the fork in the review of the upstream and dito issues (2026-11-18), and that haven't shipped.

| # | Item | Size | Checked | Notes |
| --- | --- | --- | --- | --- |
| 1 | `[ ]` **Graph writes run in the wrong order**: an insert runs before the patch of a key it depends on. | large | reproduced ([dito #428](https://github.com/ditojs/objection/issues/428), [#491](https://github.com/ditojs/objection/issues/491)) | dito fixed it in 5f9bdc4e and dedb4582. Paused on 2026-11-29 with the reproduction working. |
| 2 | `[ ]` **`upsertGraph()` calls `$beforeUpdate()` on rows that didn't change**, because of how it detects changes. | medium | reproduced | dito e90a6c47 and b8dc8743. |
| 3 | `[ ]` **Smaller graph bugs**: dito #220, #311, #217, #356 and #473, a `#ref` at the root of a graph, and two paths in a graph that collide on the same id (dito 40248f49). | medium, several pull requests | reproduced | One pull request per bug. |
| 4 | `[ ]` **Field expressions dropped with `pickJsonSchemaProperties`**: a patch of `'data:a.b'` is removed when the model picks its schema properties. | small | reproduced ([dito #204](https://github.com/ditojs/objection/issues/204)) | Check first whether 4.9.2, which fixed the neighbouring #206, covers it. |
| 5 | `[ ]` **`findById()` conditions aren't grouped** with a composite id and an `orWhere()` after it. | small | idea ([dito #271](https://github.com/ditojs/objection/issues/271)) | Reproduce first. May change SQL, so it may belong in 5.0. |
| 6 | `[ ]` **Identifiers longer than the database allows** in `withGraphJoined()` aliases: postgres cuts them at 63 characters, MySQL rejects them at 64. | medium | idea ([Vincit #2242](https://github.com/Vincit/objection.js/issues/2242)), reproduce first | A limit per dialect, with shortened aliases. |
| 7 | `[ ]` **A relation whose join property is missing** on the model loads nothing, silently. Warn, or throw in strict mode. | small | idea ([Vincit #2280](https://github.com/Vincit/objection.js/issues/2280)) | |
| 8 | `[ ]` **Review dito's commits since 2026-10-15**, about 28 of them. Most of what they fix has shipped here from our own triage, but nobody has gone through the list. | medium | not checked | Port what's better than ours, credit it, and note in `doc/fork/dito.md` what was skipped and why. |

Known and left as they are, the same as upstream:

- A custom query builder method that reads `tableRefFor()` right after the static `relatedQuery()` gets the table name, not the alias, because the alias depends on the later `for()`.
- `upsertGraph()` counts as a find query, so `$afterFind` runs on its results.
- Deleting related rows of a many-to-many relation leaves the join rows to the cascades of the database.

## Features

| # | Item | Size | Checked | Notes |
| --- | --- | --- | --- | --- |
| 1 | `[ ]` **Strict graph mode** for `insertGraph()` and `upsertGraph()`: the graph may only write what the options allow, and anything else throws instead of being ignored. | large, in phases | idea, in dito ([#429](https://github.com/ditojs/objection/issues/429)) | Opt-in in 4.x. After fixes 1 and 2, which touch the same code. |
| 2 | `[ ]` **`#unrelate` and `#delete` markers** in an upsert graph: say per row what happens to it, instead of by the options for the whole graph. | medium | idea, in dito | |
| 3 | `[ ]` **`joinRelated()` with a modifier on the `ON` clause**, so a left join can filter the related rows without dropping the parents. | medium | idea, in dito | |
| 4 | `[ ]` **`UPDATE ... RETURNING` and `DELETE ... RETURNING` on MariaDB**, as for inserts in 4.10.0. | small | knex builds it: deletes on 10.5 or newer, updates on 13 or newer | Makes `returning()` on these work on MariaDB as on postgres. |
| 5 | `[ ]` **Graph fuzz tests with more shapes**: hooks that set columns, and models with a custom query builder. | medium | part of the 2026-11-18 test plan | Tests only. The 2026-11-18 test campaign found eleven bugs, fixed in 4.7.2. |

## Typings

The public types are hand-written in `typings/`, with a check that fails when they and the code drift apart.

| # | Item | Size | Notes |
| --- | --- | --- | --- |
| 1 | `[ ]` Replace the operations' local `ChildExpression` and `RelationExpressionPojo` types with the builders' exported `RelationExpression` and `RelationNode`. | small | Internal, no release needed. |
| 2 | `[ ]` Find out why the drift check missed the typing bugs that 4.8.3 fixed, and extend it. | small | Tests only. |

The type of `toJSON()` is in [5.0](#50-breaking-changes).

## Tests and tooling

| # | Item | Size | Notes |
| --- | --- | --- | --- |
| 1 | `[ ]` **Go through the 4 skipped tests** and enable or delete each: a required property given as a query property (`tests/integration/update.js`, probably fixed by 4.8.2), the error for a duplicate relation (`withGraph.js`), an update with JSON references under `snakeCaseMappers()` on postgres (`snakeCase.js`), and `Model.concurrency` (`misc/concurrency.js`). | small | |
| 2 | `[ ]` **Pin the Postgres image.** `docker-compose.yml` uses `postgres` without a version, so the tested version changes without notice. | small | Needs a go-ahead on the version. |
| 3 | `[ ]` **Delete the `NPM_TOKEN` secret** in GitHub and set npm's publishing access to "Require two-factor authentication and disallow bypass 2fa tokens". Releases use trusted publishing since 4.9.7. | small | The owner's step, in the GitHub and npm settings. |

## 5.0: breaking changes

Collected until there are enough for a major release. Each needs a migration note in [doc/release-notes/migration.md](doc/release-notes/migration.md).

| # | Item | Why it breaks |
| --- | --- | --- |
| 1 | `[ ]` **Graph writes validate with relations.** Today `insertGraph()` and `upsertGraph()` validate a copy of each model without its relations, and `insert()` validates with them. Promised for 5.0 in the validation guide. | Validators that look at relations start to see them in graph writes. |
| 2 | `[ ]` **`snakeCaseMappers({ preserveJsonKeys })` defaults to `true`**, so the keys inside JSON columns are left alone. | Apps whose JSON columns have snake_case keys written through field expressions. |
| 3 | `[ ]` **The type of `toJSON()`** becomes a recursive JSON type: related models are plain objects, and `this.toJSON().name` works inside a model's own methods. ([Vincit #2380](https://github.com/Vincit/objection.js/issues/2380), [#1861](https://github.com/Vincit/objection.js/issues/1861)) | Code that passes `toJSON()` where a `ModelObject<T>` is expected stops compiling. |
| 4 | `[ ]` **Strict graph mode becomes the default.** | Graphs that relied on ignored nodes throw. |
| 5 | `[ ]` **Remove public but undocumented code**: `QueryBuilder.graphModifiersAtPath`, `toSql` and `findLastOperation`; the `AllSelector`, `OnSelector` and `OrderBySelector` getters; `QueryBuilderOperation.hasHook` and `hasOnAdd`; the `camelCaseKeys`, `snakeCaseKeys` and `knexIdentifierMappers` exports; `Model.getDefaultGraphOptions`, `getRelatedFindQueryMutates` and `getRelatedInsertQueryMutates`. | Code that calls them. |
| 6 | `[ ]` **`traverseAsync()` resolves nothing**, as its typings say. Today it resolves an array. | JavaScript callers that read the array. |
| 7 | `[ ]` **`Model.ModifierNotFoundError`** becomes a documented, typed class to check with `instanceof`. | Additive, but it changes what the drift check treats as internal. |
| 8 | `[ ]` **Fixes that change SQL or parsed values**, if they can't be made opt-in: parsing JSON columns once (optimization 4), grouped `findById()` conditions (fix 5). | The generated SQL or the returned values change. |

## Decisions needed

These wait for the owner:

1. **The SQL compile cache**: go ahead with the alpha, or not.
2. **5.0**: when to start it, and which of the items above go in.
3. **The Postgres version** to pin in CI.

## Order of work

What gets picked next, across the sections, when nothing else is asked for:

1. Merge the two pull requests in review when their CI is clean.
2. Optimization 3, the batch size option: small and independent.
3. Optimization 2, the ORM comparison on real MySQL: it sets the baseline.
4. Optimization 1, the SQL compile cache, once it has a go-ahead.
5. Fixes 1 and 2, the graph write order and the extra `$beforeUpdate()`.
6. Feature 4, `RETURNING` for updates and deletes on MariaDB.
7. Tests and tooling 1, the skipped tests.
8. The rest of the fixes, then feature 1, strict graph mode.
