import { isMariaDb } from '../../utils/knexUtils';
import { patchCompiler } from '../compilerPatches';
import { LIMITED_IDS_ALIAS, SAME_TABLE_ALIAS } from '../transformations/derivedTable';
import { readsTable } from './ReturningOperation';
import type { KnexCompiler } from '../compilerPatches';

interface KnexWrite {
  _method: string;
  client: { config: object };
  then(onFulfilled?: unknown, onRejected?: unknown): Promise<unknown>;
}

interface WriteCompiler {
  tableName: string;
  single: { returning?: unknown; limit?: unknown };
  grouped: { order?: unknown };
  _prepUpdate(data: unknown): string[];
  where(): string;
  del(): unknown;
  update(): unknown;
}

// A table of one row, for an update that has no other table to join.
const ONE_ROW = '(select 1 as `objectiontmp`) as `objectiontmpone`';

// `schema`.`table`, without an alias.
const PLAIN_TABLE = /^`[^`]+`(?:\.`[^`]+`)*$/;

// A value that doesn't read a column.
const PLAIN_VALUE = /^`[^`]+`(?:\.`[^`]+`)* = (?:\?|CURRENT_TIMESTAMP(?:\(\d+\))?)$/;

// A subquery in a derived table, see `derivedTable()`.
const DERIVED_START = 'in (select * from (';
const DERIVED_ENDS = [SAME_TABLE_ALIAS, LIMITED_IDS_ALIAS].map((alias) => `) as \`${alias}\`)`);

// Writes an update or a delete with a subquery as a statement of several tables, on
// MariaDB. For
//
//   delete from reviews where movieId in (select id from movies where year = 2003)
//
// MariaDB before 11.1 reads and locks every review, and looks for the movie of each.
// Newer versions still do for an `exists`. It plans a statement of several tables like
// a select: it starts with the movies, and finds their reviews with the index.
//
//   delete reviews from reviews where movieId in (select ...)
//   update reviews inner join (select 1 as x) as y set ... where movieId in (select ...)
//
// MySQL plans both forms alike.
function writeAsJoin(knexBuilder: object, tableName: string): void {
  if (!isMariaDb(knexBuilder)) {
    return;
  }

  const write = knexBuilder as KnexWrite;
  const { config } = write.client;

  patchCompiler(write, (compiler) => {
    if (!plainDeletes.get(config)?.has(tableName)) {
      joinInCompiler(compiler, tableName);
    }
  });

  if (write._method === 'del') {
    runPlainAfterViewError(write, tableName);
  }
}

function joinInCompiler(knexCompiler: KnexCompiler, tableName: string): void {
  const compiler = knexCompiler as unknown as WriteCompiler;
  const { _prepUpdate, where, del, update } = compiler;
  let values: string[] = [];
  let conditions = '';

  // knex calls them for the parts of the statement.
  compiler._prepUpdate = (data) => (values = _prepUpdate.call(compiler, data));
  compiler.where = () => (conditions = where.call(compiler));

  // A statement of several tables has no order, limit or `returning`. One whose
  // subquery reads its own table stays as it is, see `readsTableOfWrite()`.
  const canJoin = () =>
    /\bselect\b/i.test(conditions) &&
    !compiler.single.returning &&
    compiler.single.limit === undefined &&
    compiler.grouped.order === undefined &&
    !readsTable(withoutDerivedTable(conditions), tableName);

  compiler.del = () => {
    const sql = del.call(compiler);
    const table = compiler.tableName;

    return PLAIN_TABLE.test(table) && canJoin()
      ? replaceStart(sql, `delete from ${table} where`, `delete ${table} from ${table} where`)
      : sql;
  };

  // An update of several tables sets the columns in any order, which matters to a value
  // that reads one.
  compiler.update = () => {
    const sql = update.call(compiler);
    const table = compiler.tableName;

    return canJoin() && values.every((value) => PLAIN_VALUE.test(value))
      ? replaceStart(sql, `update ${table} set`, `update ${table} inner join ${ONE_ROW} set`)
      : sql;
  };
}

// Not `replace()`, which gives a `$` in the name of a table a meaning. The SQL doesn't
// have `start` when the statement has a join or an optimizer hint.
function replaceStart(sql: unknown, start: string, replacement: string): unknown {
  const index = typeof sql === 'string' ? sql.indexOf(start) : -1;

  return index === -1
    ? sql
    : (sql as string).slice(0, index) + replacement + (sql as string).slice(index + start.length);
}

// MariaDB reads a derived table before it writes, so that one can have the table of the
// statement.
function withoutDerivedTable(conditions: string): string {
  const start = conditions.indexOf(DERIVED_START);

  if (start === -1) {
    return conditions;
  }

  for (const derivedEnd of DERIVED_ENDS) {
    const end = conditions.lastIndexOf(derivedEnd);

    if (end > start) {
      return conditions.slice(0, start) + conditions.slice(end + derivedEnd.length);
    }
  }

  return conditions;
}

// The tables whose deletes stay as they are, for each knex configuration.
const plainDeletes = new WeakMap<object, Set<string>>();

// MariaDB before 11.1 rejects a delete of several tables whose subquery reads the table
// of the delete, also through a view, which the SQL doesn't show. It does so before it
// deletes anything, and the transaction goes on. Then the delete runs as it was, like
// all the later ones of the table.
function runPlainAfterViewError(write: KnexWrite, tableName: string): void {
  const { then } = write;
  const { config } = write.client;

  write.then = function (this: KnexWrite, onFulfilled, onRejected) {
    const result = then.call(this).catch((err: { errno?: number }) => {
      if (!READS_WRITTEN_TABLE.has(err.errno!) || plainDeletes.get(config)?.has(tableName)) {
        throw err;
      }

      const tables = plainDeletes.get(config) ?? new Set();
      plainDeletes.set(config, tables.add(tableName));
      return then.call(this);
    });

    return result.then(onFulfilled as undefined, onRejected as undefined);
  };
}

// ER_UPDATE_TABLE_USED and ER_VIEW_PREVENT_UPDATE.
const READS_WRITTEN_TABLE = new Set([1093, 1443]);

export { writeAsJoin };
