# Benchmarks

Runtime benchmarks of objection's own overhead. They are not part of the published package.

```sh
npm run bench                                   # all scenarios
npm run bench -- --filter rows                  # scenarios whose name matches a regex
npm run bench:compare -- --baseline ../other    # compare against another checkout
node bench/sql-check.js --baseline ../other     # check that both generate the same SQL
npm run sql-check:upstream                      # compare with objection.js 3.1.5
```

- `scenarios/mock.js` runs against a mocked knex (`testUtils/mockKnex.js`) that answers queries with canned rows. These scenarios measure only objection: building queries, running them through the operation pipeline, turning rows into models, eager loading, graph inserts and validation.
  `execute: findById with select` has five classes of operations. V8 keeps a call site fast for up to four kinds of objects, so the shared code that walks the operations of a query gets much slower with five or more, as most real queries have. The other small scenarios have four or fewer, and miss that.
- `scenarios/sqlite.js` runs the same kind of queries end to end on an in-memory SQLite database, which includes the database's own time.

Every scenario runs in its own process, warms up, and is then timed in samples (`--samples`, `--sample-ms`, `--warmup-ms`). `bench:compare` alternates between the two checkouts for `--rounds` rounds, so changes in machine load affect both alike. A change only counts when it is more than 3 times the spread between rounds.

To get a baseline checkout of another commit:

```sh
git worktree add ../objection-baseline <commit>
ln -s "$PWD/node_modules" ../objection-baseline/node_modules
# Commits from the TypeScript move on keep their source in src/; build it.
(cd ../objection-baseline && [ -d src ] && npm run build)
npm run bench:compare -- --baseline ../objection-baseline
```

## On a GitHub runner

The manual `benchmark` workflow (`.github/workflows/benchmark.yml`) times two branches, tags or commits against each other on a GitHub runner, in rounds that alternate between them, and puts the results on the run's summary page:

```sh
gh workflow run benchmark -f head=my-branch -f script=real-db   # base defaults to main
gh workflow run benchmark -f head=my-branch -f script=cold -f rounds=3
```

- `real-db.js`: a find, an update and a delete by id and an insert of a row on MySQL 8.4 of `docker-compose.yml`, with mysql2 alone, with knex, and with objection on the same knex, also with `useSqlCache`, and a CPU profile of each by package. The difference between knex and objection is objection's time on a real database. MySQL doesn't wait for the disk at a commit in it.
- `graph.js`: `insertGraph()` of a person with 2 pets with 2 toys each, in a transaction on MySQL 8.4, against knex with the same 3 inserts and with an insert per parent, also with a JSON value of 1.7 kB in each row, and a CPU profile of it by package, by function and by step. MySQL doesn't wait for the disk at a commit in it.
- `in-lists.js`: the query that loads a relation, `where key in (...)`, on MySQL 8.4 with 2 to 1,000 values, with old and with new table statistics, as it is, with hints that make MySQL look up all or none of the values, and with `force index`. It doesn't time objection.
- `stream.js`: every row of a result of 10,000 rows on MySQL 8.4, with the streams of mysql2 and knex and with `stream()`, against awaiting the query with knex and with objection, and a CPU profile of each by package.
- `orms/run.js`, as `-f script=orms`: this fork against knex, kysely and the other ORMs, see [below](#against-other-orms-on-mysql). It only runs `head`, and takes about 7 minutes a round. MySQL doesn't wait for the disk at a commit in it.
- `cold.js`: objection's own time for a query on the mocked knex, in a tight loop and after a pause: spinning 200 µs, spinning 200 µs over an 8 MB buffer (cold CPU caches), and sleeping 1 ms (as for the answer of a database). The mocked scenarios above run hot, so they show less than a real database does.

## Compared with objection.js 3.1.5

`npm run sql-check:upstream` installs objection.js 3.1.5 into `.upstream/` and runs `sql-check.js` against it, with the known differences in `upstream-differences.json`. Each entry names a scenario, optionally a client, the reason, and the docs that describe the change. The check fails on a difference that isn't listed, and on an entry that no longer differs. Of the 25 mocked scenarios, 14 generate the same SQL and results as 3.1.5 on postgres, MySQL and SQLite. The others differ on purpose: the expression methods and `stream()`, which the fork adds, `orWhere()` that no longer escapes a relation's conditions, and batch inserts on MySQL and SQLite.

A new difference is either a change to document, in the changelog and `upstream-differences.json`, or a bug.

## Concurrent graph writes

`npm run stress:graph` runs 20 `upsertGraph()` calls at the same time, without a transaction, on MySQL 8.4 and MariaDB 10.6 and 11.4 of `docker-compose.yml`. It runs every combination of foreign keys on the join table, an item that every owner shares, and graph write concurrency 1 and 4, for 20 rounds each: 9,600 calls. Each call patches, inserts, deletes and unrelates many-to-many rows and patches and inserts has-many rows. After every round it checks that each owner has exactly the graph it asked for. It fails on any wrong result or other error, and on deadlocks and lock wait timeouts between calls that write different rows, and prints the failing statements. With the shared item, the calls write the same rows (even owners delete it while odd owners unrelate it), which can deadlock with any queries, so those deadlocks are counted but don't fail it: CI saw 1 in 2,400 such calls on MariaDB 10.6.

```sh
docker compose up -d mysql mariadb10 mariadb11
npm run stress:graph
node bench/stress-graph-writes.js --rounds 3 --databases mysql   # fewer rounds, one database
node bench/stress-graph-writes.js --lib ../objection-old         # another checkout
```

It tests the 4.2.2 fix, which deletes the many-to-many rows of `upsertGraph()` by id. On 4.2.1, the release before it, 68 and 94 of the 3,200 calls on MariaDB 10.6 deadlocked in two runs, all between calls that write different rows. On 4.4.1, none of the 9,600 calls did locally. It takes about 3.5 minutes. CI runs 5 rounds of it. Run all 20 before releasing a change to graph writes.

## On a busy machine

Times depend on what else runs on the machine. Two more tools compare checkouts in ways that depend on it much less:

```sh
node bench/compare.js --baseline ../other --metric cpu   # CPU time of the worker instead of wall time
node bench/count.js --baseline ../other                  # CPU instructions per operation
```

`count.js` runs each scenario under `perf stat` in single-threaded Node processes, so that V8's background compiler and GC threads don't add to the counts. The counts repeat within about ±1%. It needs `perf` and `sudo sysctl kernel.perf_event_paranoid=1` (until the next reboot).

With `--max-change 1`, `count.js` exits with 1 when a scenario takes more than 1% more instructions than the baseline. A scenario over the limit is measured again with ten times the iterations (up to 20,000) after the same warmup, and that count decides. The work of each operation counts as much as before then, and what happens once, like V8 compiling a function in the measured iterations of one checkout and in the warmup of the other, counts a tenth. In #468, `build: $relatedQuery with orWhere` counted +2.8%, of which all was V8 compiling, and −0.4% for longer, while an earlier version of that pull request, which did more work in each delete, still counted +4.0% for longer in `execute: delete with where`. Every scenario has the same limit.

Until #573, a scenario of more than 10 million instructions was measured again with as many iterations as before: it had ten times the `--target`, which the 300 iterations that every scenario gets at least already covered. In #572, `rows: stream 1000 rows` counted +5.0% both times, all of it one more garbage collection in the measured iterations. With 400 to 1,900 rows, V8 allocated and kept the same number of bytes in both checkouts, within 0.4%.

The Node processes run with an old generation larger than any scenario needs (`--initial-old-space-size=512`) and no pretenuring (`--no-allocation-site-pretenuring`), so that a full collection or a pretenuring decision can't land differently in the two checkouts. Without them, a little more heap or code, from the machine or an unrelated change, moved the eager loading scenarios by 7–15%: a full collection fell inside the measured iterations of one checkout and not the other, or V8 started allocating the objects of an allocation site in the old generation. With 1 to 8 MB more heap, the same `withGraphJoined` code measured 15% fewer instructions without the flags, and at most 0.36% fewer with them. The flags don't change the counts of the other scenarios: `execute: insert 1 row` measured 83.5k instructions without them and 83.4k with them. A fixed young generation (`--min-semi-space-size=16 --max-semi-space-size=16`) is left out: it made `insert 1 row` measure 120.4k.

The instructions of the measured iterations are the count of a process that runs the warmup and the iterations, less the count of one that runs only the warmup. Both run a scavenge after the warmup (`global.gc({ type: 'minor' })`, with `--expose-gc`), so that the iterations start with an empty young generation. A full collection there tripled the counts of small queries, as the iterations after it compiled code again, which hid the cost of a change in them. Before, how full it was after the warmup decided whether a scavenge fell inside the iterations, and that depended on where each checkout's files are loaded from: with the same code in both, CI measured `execute: delete with where` +2.4% with the pull request's checkout as the change and −2.0% with the sides swapped (#168, #175). A scavenge costs about 1,200 instructions per iteration of that scenario.

Both checkouts are measured from the same path: `count.js` copies their `lib` folders to a temporary folder, and moves each copy to the same place there for its turn. Two checkouts had two paths before, and the path alone changes the count: with `main` on both sides, CI measured `execute: patch by id with a JSON value` +1.5%, and +1.9% with more iterations, about 3.3k instructions for each operation. So every pull request would have failed the 1% limit, also one that only adds comments (#466).

## In CI

`.github/workflows/checks.yml` runs on every pull request. It builds the pull request and `main` in two checkouts, and runs `sql-check.js`, `scripts/typings-bench.js --check` and `count.js --max-change 1` against `main`, and `sql-check.js` against objection.js 3.1.5 with `upstream-differences.json`. A pull request with the `sql-change` label reports SQL differences without failing.

GitHub's runners don't have the hardware counters `perf` needs, so CI counts with valgrind (`--counter valgrind`). Its counts of the same code repeat within 0.2%, but every process takes about 20 seconds longer, so CI runs one count per checkout (`--runs 1`), fewer iterations (`--target 3e8`) and a scenario per CPU (`--jobs`). It only checks the scenarios on the mocked knex: under valgrind, the SQLite scenarios (SQLite's threads) and the "1 ms per query" ones (timers) vary by several percent between runs of the same code. See [checks on pull requests](../doc/guide/contributing.md#checks-on-pull-requests).

When `count.js` finds a scenario slower and it isn't clear why, the `count-functions` workflow (`.github/workflows/count-functions.yml`) counts the instructions per operation of each function in two branches, tags or commits, and lists the functions whose counts differ most. Run it from the Actions tab, or with `gh workflow run count-functions -f head=<branch> -f filter='<scenarios>'` (`base` is `main` unless given); the report is on the run's summary page. It runs `bench/count-functions.js`, which runs the processes of `count.js` under valgrind's callgrind, with Node's map of the code V8 compiles (`--perf-basic-prof`) to name the JavaScript functions. A function keeps the tier V8 compiled it to (`~` interpreted, `^` baseline, `+` Maglev, `*` TurboFan), so a function that V8 optimizes on one side and not the other shows as such, and a second table adds up the tiers. A first table adds up the JavaScript of each file and the parts of V8: its compilers, its garbage collector and its builtins. An interpreted function's own count is only its entry into the interpreter: its bytecode runs in V8's bytecode handlers, which are counted as such.

When most of a difference is V8 collecting garbage, the change may keep the objects of a query alive for longer. V8's own figures show it in seconds, without counting. Run the worker in both checkouts, and compare the number of scavenges and the sum of their `promoted` bytes:

```sh
node --single-threaded --hash-seed=1 --random-seed=1 --initial-old-space-size=512 \
  --no-allocation-site-pretenuring --expose-gc --trace-gc --trace-gc-nvp \
  bench/count-worker.js bench/scenarios/mock.js 'graph: withGraphJoined [pets.toys] x100' <checkout> 150 300 | grep gc=s
```

In #388, a closure around the callback of `join()` counted 18% more instructions in that scenario, of which its own code was 607. It promoted 65 MB instead of 6 MB. Checking the join after knex added it, without the closure, counted the same as `main`.

When most of a difference is V8 compiling (the `V8 compiling` areas), the change usually moved a compilation across the end of the warmup rather than adding work: V8 optimizes a function once it has run an amount of the function's bytecode, so a hot function that grows is optimized later, and one compile that falls in the measured iterations counts on every operation. Which functions are compiled after the warmup shows without counting, and the same as in CI, as the processes are single-threaded: run the worker with `count.js`'s flags, the warmup and iterations that `count-functions` printed, and V8's traces, in both checkouts, and compare the `completed compiling` lines after the `testing` scavenge, which ends the warmup:

```sh
node --single-threaded --hash-seed=1 --random-seed=1 --initial-old-space-size=512 \
  --no-allocation-site-pretenuring --expose-gc --trace-opt --trace-deopt --trace-gc \
  bench/count-worker.js bench/scenarios/mock.js 'execute: find 1 row' <checkout> 452 904
```

On `release/5.0`, `createModelsFromDatabaseRowsWithout()` grew from 146 to 198 bytes of bytecode, and TurboFan compiled it after the 150 warmup operations of `withGraphFetched [pets.toys, movies] x100` instead of before: 46.6k more instructions per operation, most of the +1.1%. Moving the new code to a function of its own made the compilations after the warmup the same as on `main`.

`node bench/profile.js "<scenario>"` runs one scenario under the CPU profiler and prints the functions with the most self time. With `--orm`, it runs an ORM scenario on MySQL instead (see below).

## Against other ORMs on MySQL

`bench/orms` runs the same 13 scenarios on this checkout, objection 4.4.2 and 3.1.5, raw knex, kysely, drizzle-orm, sequelize, typeorm and mikro-orm, on a real MySQL through the mysql2 driver: finds by id, of 100 and of 1000 rows, inserts of 1 and 100 rows, updates, deletes, eager loading with separate queries and with one query, a transaction, a nested insert, and an `upsertGraph()` with and without a transaction, which only the objection versions run. The latest results are in [Performance](../doc/fork/performance.md#compared-with-other-orms). Each contender uses its own idiomatic API on the same tables.

`fork-native-pool` is this checkout on mysql2's own pool, through knex's `connectionPool` option, instead of knex's pool. It isn't run by default: add it with `--contenders`. See [mysql2's own connection pool](../doc/fork/mysql.md#mysql2-s-own-connection-pool).

`fork-sql-cache` is this checkout with [`useSqlCache`](../doc/api/model/static-properties.md#static-usesqlcache) on for every model, which runs the SQL of a query of the same shape again instead of building it. `fork-prepared` also runs that SQL as [prepared statements](../doc/api/model/static-properties.md#static-usepreparedstatements). They aren't run by default either: compare them with `--contenders fork,fork-sql-cache,fork-prepared`.

`BENCH_CLIENT=pg` runs the benchmark on postgres instead of MySQL, on port 5432 as `postgres` unless `BENCH_PORT` and `BENCH_USER` say otherwise. Only this checkout runs there, with and without `useSqlCache`: `BENCH_CLIENT=pg npm run bench:orms -- --contenders fork,fork-sql-cache`.

```sh
npm --prefix bench/orms install          # its dependencies, kept out of the root package
docker compose up -d mysql
npm run bench:orms                       # all contenders and scenarios
npm run bench:orms -- --contenders fork,knex,kysely --filter "find" --rounds 5
```

Every contender runs every scenario in a new process on tables copied from templates, so that each run starts from the same state. The rounds run the contenders in alternating order, and a contender's time is the median of its rounds. The database is `bench_orms` on 127.0.0.1:3306 as root; `BENCH_HOST`, `BENCH_PORT`, `BENCH_USER`, `BENCH_PASSWORD` and `BENCH_DB` change it. The writes include MySQL's commit to disk, except in the benchmark workflow, so they are best run on an otherwise quiet machine, or [in the workflow](https://github.com/abedmurrar/objection.js/actions/workflows/benchmark.yml).

## Results of the perf branch

`npm run bench:compare -- --rounds 5` of the perf branch against `7f34d7a6`, the commit before it, on Node 24.17 (a 4-core laptop). "noise" means the change was smaller than 3 times the spread between rounds.

| Scenario                                                             |   Before |    After |         Change |
| -------------------------------------------------------------------- | -------: | -------: | -------------: |
| transaction: bindKnex + validated insert                             |  1.44 ms | 122.7 µs |     **−91.5%** |
| validate: 1000 models with defaults                                  |  2.71 ms |  1.23 ms |     **−54.8%** |
| rows: toJSON 1000 models                                             |  2.34 ms |  1.31 ms |     **−44.0%** |
| graph: withGraphFetched [pets.toys, movies] on MySQL, 1 ms per query |  8.90 ms |  6.80 ms |     **−23.5%** |
| graph: withGraphJoined [pets.toys] x100                              |  1.51 ms |  1.21 ms |     **−19.5%** |
| execute: findById                                                    |  34.4 µs |  27.7 µs |     **−19.4%** |
| execute: insert 1 row                                                |  14.4 µs |  11.8 µs |     **−18.6%** |
| write: upsertGraph 20 persons with pets                              |  3.97 ms |  3.38 ms |     **−14.7%** |
| execute: find 1 row                                                  |  18.0 µs |  15.6 µs |     **−13.6%** |
| write: insertGraph 50 persons with pets (validated)                  |  1.17 ms |  1.02 ms |     **−12.6%** |
| write: batch insert 100 rows                                         | 181.9 µs | 161.2 µs |     **−11.4%** |
| build: expressions                                                   |  56.9 µs |  52.1 µs |      **−8.4%** |
| build: where/orderBy/limit                                           |  14.4 µs |  12.7 µs | −12.1% (noise) |
| build: $relatedQuery with orWhere                                    |  19.5 µs |  17.6 µs |  −9.7% (noise) |
| graph: withGraphFetched [pets.toys, movies] x100                     |  1.45 ms |  1.36 ms |  −6.6% (noise) |
| rows: find 1000 rows                                                 |  1.71 ms |  1.69 ms |  −1.0% (noise) |
| rows: find 1000 rows (snakeCaseMappers)                              |  2.23 ms |  2.22 ms |  −0.7% (noise) |
| sqlite: findById                                                     | 154.2 µs | 138.8 µs | −10.0% (noise) |
| sqlite: withGraphJoined [pets.toys] x100                             | 10.08 ms |  9.41 ms |  −6.6% (noise) |
| sqlite: find 1000 rows                                               | 10.41 ms |  9.74 ms |  −6.4% (noise) |
| sqlite: insertGraph 20 persons in a transaction (validated)          |  7.42 ms |  7.01 ms |  −5.6% (noise) |
| sqlite: withGraphFetched [pets.toys, movies] x100                    |  7.19 ms |  7.19 ms |  −0.0% (noise) |

Most of the time of reading 1000 rows is `JSON.parse()` of the two JSON columns, which objection can't avoid. On SQLite the database's own time is most of the total.
