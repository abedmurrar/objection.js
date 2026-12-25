import { isFunction, isEmpty, isObject, isPlainObject } from '../../utils/objectUtils';
import { QueryBuilderOperation } from './QueryBuilderOperation';
import { convertFieldExpressionsToRaw } from './UpdateOperation';
import { InsertOperation } from './InsertOperation';
import { DelegateOperation } from './DelegateOperation';
import { isMySql, mySqlHasRowAlias } from '../../utils/knexUtils';
import { after } from '../../utils/promiseUtils';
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
    this.args = args;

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

    return after(insertOp.prepareMySqlMerge(builder), () => result);
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    // knex's `onConflict()` returns a builder of its own, whose `merge()`
    // returns the query.
    const query = this.buildMerge(knexBuilder, builder);

    if (this.usesRowAlias(builder)) {
      useRowAlias(query);
    }

    return query;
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

  buildMerge(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    if (!isFunction(knexBuilder.merge)) {
      throw new Error('merge method can only be chained right after onConflict method');
    }

    const insertOp = findInsertOperation(builder);
    // An `AUTO_INCREMENT` id column on MySQL. See `prepareMySqlMerge()`.
    const idColumn = insertOp !== null ? insertOp.mergeIdColumn : null;

    if (this.model) {
      const json = this.model.$toDatabaseJson(builder);
      const convertedJson = convertFieldExpressionsToRaw(builder, json);

      return knexBuilder.merge(
        idColumn !== null ? withLastInsertId(builder, convertedJson, idColumn) : convertedJson,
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
        const rowAlias = this.usesRowAlias(builder);
        const json: Record<string, unknown> = {};

        for (const column of columns) {
          json[column] = rowAlias
            ? knex.raw('??', [`${ROW_ALIAS}.${column}`])
            : knex.raw('values(??)', [column]);
        }

        // The id column is in the row alias too, if the insert sets it to null.
        return knexBuilder.merge(
          withLastInsertId(builder, json, idColumn, rowAlias ? builder.tableName() : null),
        );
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
// the same as postgres and SQLite call it.
const ROW_ALIAS = 'excluded';

interface MySqlCompiler {
  client: { raw(sql: string, bindings: unknown[]): unknown };
  _merge(updates: unknown, insert: unknown): string;
  _prepInsert(insert: unknown): { columns: string[] } | string;
  toSQL(method: unknown, tz: unknown): unknown;
}

// On MySQL 8.0.19+, names the inserted row with a row alias, and updates from
// it: `insert into t (a, b) values (?, ?) as excluded on duplicate key update
// a = excluded.a`. knex 3.3 compiles `a = values(a)`, which MySQL deprecated in
// 8.0.20 and warns about on every upsert.
//
// knex adds the update clause, from its MySQL compiler's `_merge()`, right
// after the values, where the alias goes. So the compiler of this query gets a
// `_merge()` that writes the alias first, and turns `merge()` and
// `merge([columns])` into updates from it. `toSQL()` is the same as knex's
// otherwise. An insert of a raw or of a query keeps `values(a)`: MySQL has no
// row alias after a select. This relies on knex's `queryCompiler()`, `_merge()`
// and `_prepInsert()`, which the tests on MySQL 8.4 check.
function useRowAlias(knexBuilder: KnexBuilder): void {
  knexBuilder.toSQL = function (
    this: { client: { queryCompiler(b: unknown): MySqlCompiler }; _method: unknown },
    method: unknown,
    tz: unknown,
  ) {
    const compiler = this.client.queryCompiler(this);
    const merge = compiler._merge;

    compiler._merge = function (this: MySqlCompiler, updates: unknown, insert: unknown): string {
      if (!isPlainObject(insert) && !(Array.isArray(insert) && insert.every(isPlainObject))) {
        return merge.call(this, updates, insert);
      }

      if (updates === undefined || Array.isArray(updates)) {
        const prepared = Array.isArray(updates) ? null : this._prepInsert(insert);
        const columns = Array.isArray(updates)
          ? (updates as string[])
          : typeof prepared === 'string'
            ? []
            : prepared!.columns;
        const json: Record<string, unknown> = {};

        for (const column of columns) {
          json[column] = this.client.raw('??', [`${ROW_ALIAS}.${column}`]);
        }

        updates = json;
      }

      return ` as \`${ROW_ALIAS}\`` + merge.call(this, updates, insert);
    };

    return compiler.toSQL(method || this._method, tz);
  } as KnexBuilder['toSQL'];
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
  builder: QueryBuilder,
  json: Record<string, unknown>,
  idColumn: string,
  table: string | null = null,
): Record<string, unknown> {
  if (Object.hasOwn(json, idColumn)) {
    return json;
  }

  const column = table === null ? idColumn : `${table}.${idColumn}`;
  return { ...json, [idColumn]: builder.knex().raw('LAST_INSERT_ID(??)', [column]) };
}

export { MergeOperation };
