import { isFunction, isEmpty, isObject, isPlainObject, isString } from '../../utils/objectUtils';
import { QueryBuilderOperation } from './QueryBuilderOperation';
import { convertFieldExpressionsToRaw } from './UpdateOperation';
import { InsertOperation } from './InsertOperation';
import { DelegateOperation } from './DelegateOperation';
import { isMySql, isPostgres, mySqlHasRowAlias } from '../../utils/knexUtils';
import { after } from '../../utils/promiseUtils';
import { patchCompiler, type KnexCompiler } from '../compilerPatches';
import type { KnexBuilder, Model, OperationOptions, QueryBuilder } from './types';

class MergeOperation extends QueryBuilderOperation {
  declare model: Model | null;
  declare args: unknown[] | null;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);
    this.model = null;
    this.args = null;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    // `merge('title')`, as `onConflict('id')` takes one column too. knex took a string for
    // no argument, and updated all the columns of the insert.
    this.args = isString(args[0]) ? [[args[0]]] : args;

    if (!isEmpty(args) && isObject(args[0]) && !Array.isArray(args[0])) {
      const json = args[0];
      const modelClass = builder.modelClass();

      this.model = modelClass.ensureModel(json, { patch: true });
    }

    return true;
  }

  // On MySQL, finds out whether the update can report the id of an existing
  // row. See `InsertOperation.prepareMySqlMerge()`. The insert operation comes
  // before this one, so its `$beforeInsert()` hooks have run.
  onBefore2(builder: QueryBuilder, result: unknown): unknown {
    if (!isMySql(builder.knex())) {
      return result;
    }

    const insertOp = findInsertOperation(builder);

    if (insertOp === null) {
      return result;
    }

    return after(insertOp.prepareMySqlMerge(builder, this.updatesId(builder)), () => result);
  }

  // Whether an existing row gets the id of the inserted one.
  updatesId(builder: QueryBuilder): boolean {
    const updates = (this.args as unknown[])[0];

    if (this.model !== null) {
      return this.model.$hasId();
    }

    return !Array.isArray(updates) || updates.includes(builder.modelClass().getIdColumn());
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    if (!isFunction(knexBuilder.merge)) {
      throw new Error('merge method can only be chained right after onConflict method');
    }

    const insertOp = findInsertOperation(builder);
    // An `AUTO_INCREMENT` id column on MySQL. See `prepareMySqlMerge()`.
    const idColumn = insertOp !== null ? insertOp.mergeIdColumn : null;

    if (this.usesRowAlias(builder)) {
      // knex's `onConflict()` returns a builder of its own, whose `merge()`
      // returns the query.
      const query = knexBuilder.merge(...(this.args as unknown[]));
      const id = idColumn !== null ? { column: idColumn, table: builder.tableName() } : null;
      patchCompiler(query, (compiler) => mergeFromRowAlias(compiler, id));
      return query;
    }

    return this.buildMerge(knexBuilder, builder, insertOp, idColumn);
  }

  // `merge()` and `merge([columns])` on MySQL 8.0.19+, whose updates the fork
  // writes itself, all qualified. An object of updates keeps `values(col)`:
  // with a row alias, a column without a table in it, like `ref('hits')`, is
  // ambiguous, and MySQL rejects the statement.
  usesRowAlias(builder: QueryBuilder): boolean {
    const updates = (this.args as unknown[])[0];

    return (
      this.model === null &&
      (updates === undefined || Array.isArray(updates)) &&
      mySqlHasRowAlias(builder.knex())
    );
  }

  buildMerge(
    knexBuilder: KnexBuilder,
    builder: QueryBuilder,
    insertOp: InsertOperation | null,
    idColumn: string | null,
  ): KnexBuilder {
    if (this.model) {
      const json = this.model.$toDatabaseJson(builder);
      // On postgres, a column alone is ambiguous in the updates of a conflict: the
      // table has it, and so has the row in `excluded`.
      const table = isPostgres(builder.knex()) ? builder.tableRef() : null;
      const convertedJson = convertFieldExpressionsToRaw(builder, json, table);

      return knexBuilder.merge(
        idColumn !== null
          ? withLastInsertId(builder.knex(), convertedJson, idColumn)
          : convertedJson,
      );
    }

    if (idColumn !== null) {
      const updates = (this.args as unknown[])[0];
      // The columns that knex updates with `merge([columns])`, or with `merge()`
      // all the inserted ones, as `col = values(col)` or `col = excluded.col`.
      const columns = Array.isArray(updates)
        ? (updates as string[])
        : updates === undefined
          ? Object.keys(insertOp!.models[0].$toDatabaseJson(builder))
          : null;

      if (columns !== null) {
        const knex = builder.knex();
        const json: Record<string, unknown> = {};

        for (const column of columns) {
          json[column] = knex.raw('values(??)', [column]);
        }

        return knexBuilder.merge(withLastInsertId(knex, json, idColumn));
      }
    }

    return knexBuilder.merge(...(this.args as unknown[]));
  }

  toFindOperation(): QueryBuilderOperation | null {
    return null;
  }

  clone(): this {
    const clone = super.clone();
    clone.model = this.model;
    clone.args = this.args;
    return clone;
  }
}

// The name of the row that an upsert tried to insert, in the SQL of MySQL 8.0.19+,
// the same as postgres and SQLite call it. Quoted here, as `??` would convert it
// with an identifier mapping like `knexSnakeCaseMappers({ upperCase: true })`.
const ROW_ALIAS = '`excluded`';

interface MySqlCompiler extends KnexCompiler {
  _merge(updates: unknown, insert: unknown): string;
  _prepInsert(insert: unknown): { columns: string[] } | string;
}

// On MySQL 8.0.19+, names the inserted row with a row alias, and updates from
// it: `insert into t (a, b) values (?, ?) as excluded on duplicate key update
// a = excluded.a`. knex 3.3 compiles `a = values(a)`, which MySQL deprecated in
// 8.0.20 and warns about on every upsert.
//
// The row alias only has the columns of the insert. A column of
// `merge([columns])` that the insert leaves out keeps `values(a)`, which is its
// default, as `excluded.a` is on postgres and SQLite.
//
// knex adds the update clause, from its MySQL compiler's `_merge()`, right
// after the values, where the alias goes. So the compiler of this query gets a
// `_merge()` that writes the alias first, and turns `merge()` and
// `merge([columns])` into updates from it. An insert of a raw or of a query
// keeps `values(a)`: MySQL has no row alias after a select. This relies on
// knex's `_merge()` and `_prepInsert()`, which the tests on MySQL 8.4 check.
//
// `id` is the id column to report the existing row's id with, and its table:
// the row alias can have the column too.
function mergeFromRowAlias(
  knexCompiler: KnexCompiler,
  id: { column: string; table: string } | null,
): void {
  const compiler = knexCompiler as MySqlCompiler;
  const merge = compiler._merge;

  compiler._merge = function (this: MySqlCompiler, updates: unknown, insert: unknown): string {
    const rows = Array.isArray(insert) ? insert : [insert];

    if (!rows.every(isPlainObject)) {
      return merge.call(this, updates, insert);
    }

    const { client } = this;
    const prepared = Array.isArray(updates) ? null : this._prepInsert(insert);
    const columns = Array.isArray(updates)
      ? (updates as string[])
      : typeof prepared === 'string'
        ? []
        : prepared!.columns;
    const json: Record<string, unknown> = {};

    for (const column of columns) {
      json[column] =
        prepared !== null || rows.some((row) => Object.hasOwn(row as object, column))
          ? client.raw(`${ROW_ALIAS}.??`, [column])
          : client.raw('values(??)', [column]);
    }

    return ` as ${ROW_ALIAS}${merge.call(
      this,
      id === null ? json : withLastInsertId(client, json, id.column, id.table),
      insert,
    )}`;
  };
}

// The insert operation, also when an operation like `insertAndFetch()`
// delegates to it.
function findInsertOperation(builder: QueryBuilder): InsertOperation | null {
  let op = builder.findOperation(InsertOperation) as QueryBuilderOperation | null;

  while (op instanceof DelegateOperation && !(op instanceof InsertOperation)) {
    op = op.delegate;
  }

  return op instanceof InsertOperation ? op : null;
}

// `id = LAST_INSERT_ID(id)` after the updates, unless they set the id
// themselves. Makes MySQL report the id of the existing row.
function withLastInsertId(
  knex: { raw(sql: string, bindings: unknown[]): unknown },
  json: Record<string, unknown>,
  idColumn: string,
  table: string | null = null,
): Record<string, unknown> {
  if (Object.hasOwn(json, idColumn)) {
    return json;
  }

  const column = table === null ? idColumn : `${table}.${idColumn}`;
  return { ...json, [idColumn]: knex.raw('LAST_INSERT_ID(??)', [column]) };
}

export { MergeOperation };
