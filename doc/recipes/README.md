# Find a recipe

Short, complete answers to things that apps need, from the first query to production. Their code runs in the tests on SQLite, MySQL, MariaDB and Postgres, on the [example schema](/guide/example-schema.md).

New to objection? Start with [getting started](/guide/getting-started.md), and then read the [tips that are easy to miss](/recipes/tips.md).

A query returns something strange? See the [common issues](/recipes/common-issues.md) first.

## Writing queries

| I want to | Recipe |
| --- | --- |
| use an SQL function or a piece of raw SQL | [Raw queries](/recipes/raw-queries.md) |
| mix `and` with `or` | [Precedence and parentheses](/recipes/precedence-and-parentheses.md) |
| compare with the result of another query | [Subqueries](/recipes/subqueries.md) |
| select or filter by a joined table | [Joins](/recipes/joins.md) |
| reuse a filter in many queries | [Modifiers](/recipes/modifiers.md) |
| get averages, counts, a top 3 or a running total | [Reports and totals](/recipes/reports-and-totals.md) |
| find the rows that have a word, the best first | [Full-text search](/recipes/full-text-search.md) |
| add a row with the total of the groups | [Totals with WITH ROLLUP](/recipes/reports-and-totals.md#totals-with-with-rollup) |
| add my own methods to queries | [Custom query builder](/recipes/custom-query-builder.md) |

## Relations

| I want to | Recipe |
| --- | --- |
| find rows by what they're related to | [Relation subqueries](/recipes/relation-subqueries.md) |
| load only the latest 3 comments of each post | [The latest rows of each parent](/recipes/latest-rows-per-parent.md) |
| choose between `withGraphFetched()` and `withGraphJoined()` | [Fetched or joined](/recipes/fetched-or-joined.md) |
| load categories in categories, or nested replies with their authors | [Trees and hierarchies](/recipes/trees-and-hierarchies.md) |
| store more columns in a join table | [Join table extra properties](/recipes/extra-properties.md) |
| let comments belong to posts, photos or anything | [Polymorphic associations](/recipes/polymorphic-associations.md) |
| relate three tables through one join table | [Ternary relationships](/recipes/ternary-relationships.md) |

## Writing data

| I want to | Recipe |
| --- | --- |
| insert a row, or update it if it exists | [Upserts and bulk writes](/recipes/upserts-and-bulk-writes.md) |
| insert or update many rows with one statement | [Many rows in one statement](/recipes/upserts-and-bulk-writes.md#many-rows-in-one-statement) |
| count views or likes without losing any | [Counters](/recipes/upserts-and-bulk-writes.md#counters) |
| upsert when the unique index has a condition, like `where deletedAt is null` | [Conflicts on part of a table](/recipes/upserts-and-bulk-writes.md#conflicts-on-part-of-a-table) |
| update, insert or delete rows from a list in one statement, on PostgreSQL | [MERGE on PostgreSQL](/recipes/upserts-and-bulk-writes.md#merge-on-postgresql) |
| import thousands of rows | [Importing many rows](/recipes/upserts-and-bulk-writes.md#importing-many-rows), or [large graphs](/recipes/large-graph-inserts.md) with their relations |
| load a hundred thousand rows fast on PostgreSQL | [Bulk loads with COPY](/recipes/upserts-and-bulk-writes.md#bulk-loads-with-copy-on-postgresql) |
| save a form with a list, like tags or a cast | [Syncing a relation](/recipes/syncing-a-relation.md) |
| stop two users from overwriting each other | [A version column](/recipes/locking-and-concurrent-updates.md#a-version-column) |
| build a job queue on a table | [A queue of jobs](/recipes/locking-and-concurrent-updates.md#a-queue-of-jobs) |
| retry after a deadlock | [Retrying after a deadlock](/recipes/locking-and-concurrent-updates.md#retrying-after-a-deadlock) |
| run a task on one server at a time | [Advisory locks](/recipes/locking-and-concurrent-updates.md#advisory-locks) |
| hide deleted rows and restore them | [Soft deletes](/recipes/soft-deletes.md) |
| read a row, or its relations, as they were last week, on MariaDB | [Row history on MariaDB](/recipes/row-history.md) |
| get the changed rows back from a write | [PostgreSQL "returning" tricks](/recipes/returning-tricks.md) |
| get the values before and after an update, on PostgreSQL 18 | [Old and new values](/recipes/returning-tricks.md#old-and-new-values) |

## JSON

| I want to | Recipe |
| --- | --- |
| search and sort by a field of a JSON column | [JSON queries](/recipes/json-queries.md) |
| store a plain string in a JSON column | [JSON columns that hold strings](/recipes/json-string-columns.md) |
| count or join the items of a JSON array, or pass a list of ids as one value | [Rows from JSON arrays](/recipes/rows-from-json-arrays.md) |
| make JSON queries fast on Postgres | [Indexing PostgreSQL JSONB columns](/recipes/indexing-postgresql-jsonb-columns.md) |

## Models

| I want to | Recipe |
| --- | --- |
| use another id column than `id` | [Custom id column](/recipes/custom-id-column.md) |
| use UUIDs as ids, also as `BINARY(16)` on MySQL | [UUIDs as ids](/recipes/custom-id-column.md#uuids-as-ids) |
| use an id of several columns | [Composite keys](/recipes/composite-keys.md) |
| relate rows whose id has the tenant | [A tenant in the ids](/recipes/composite-keys.md#a-tenant-in-the-ids) |
| set `createdAt` and `updatedAt` | [Timestamps](/recipes/timestamps.md#timestamps) |
| give a property a default | [Default values](/recipes/timestamps.md#a-fixed-default) |
| validate with my own rules | [Custom validation](/recipes/custom-validation.md) |
| validate with Zod | [Zod](/recipes/custom-validation.md#zod) |
| keep `snake_case` in the database and `camelCase` in the code | [Snake case to camel case conversion](/recipes/snake-case-to-camel-case-conversion.md) |
| write a plugin in TypeScript | [TypeScript plugins](/recipes/plugins.md) |
| keep a password hash out of every response | [Hidden columns](/recipes/hidden-columns.md) |

## In an app

| I want to | Recipe |
| --- | --- |
| let a client filter and sort a list, safely | [Filtering and sorting from a request](/recipes/filtering-and-sorting.md) |
| know which arguments are bound and which become SQL | [What is bound and what is SQL](/recipes/values-and-structure.md) |
| keep each customer's rows apart in shared tables, in every query and relation | [Named filters](/recipes/named-filters.md) |
| page a list, or scroll it without end | [Paging](/recipes/paging.md) |
| turn database errors into responses | [Error handling](/recipes/error-handling.md) |
| give each customer a database | [Multitenancy using multiple databases](/recipes/multitenancy-using-multiple-databases.md) |
| test a query without a database | [The SQL of a query](/recipes/testing-sql.md#the-sql-of-a-query) |
| test against a real database, and roll each test back | [Testing against a real database](/recipes/testing-sql.md#against-a-real-database) |
| know which database and driver settings change what a query returns | [Settings that change results](/recipes/database-settings.md) |
| put the app into one file with esbuild, or run it in Next.js | [Bundling an app](/recipes/bundling.md) |

## Speed and monitoring

| I want to | Recipe |
| --- | --- |
| spend less time building the same query | [Caching the SQL of small queries](/recipes/sql-cache.md) |
| read a small table like statuses or countries from memory | [Caching lookup tables](/recipes/lookup-tables.md) |
| read a million rows without running out of memory | [Streaming](/recipes/streaming.md) |
| see each query in my monitoring | [Tracing](/recipes/tracing.md) |
| find queries that run once for each row of another query | [Finding N+1 queries](/recipes/n-plus-one-queries.md) |
| stop the queries of a request whose client went away, or that ran out of time | [Cancelling queries](/recipes/cancelling-queries.md) |
| see which request ran a slow query in the database | [Tagging queries with the request](/recipes/tagging-queries.md) |
| send reads to read replicas and writes to the primary | [Read replicas](/recipes/read-replicas.md) |

Is something missing? [Open an issue](https://github.com/abedmurrar/objection.js/issues) and say what you wanted to do.
