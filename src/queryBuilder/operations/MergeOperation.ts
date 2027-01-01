import { isFunction, isEmpty, isObject, isPlainObject, isString } from '../../utils/objectUtils';
import { QueryBuilderOperation } from './QueryBuilderOperation';
import { convertFieldExpressionsToRaw } from './UpdateOperation';
import { InsertOperation, findAutoIncrementProperty, isZero } from './InsertOperation';
import { DelegateOperation } from './DelegateOperation';
import {
  isMySql,
  isPostgres,
  mariaDbReturnsInsertedRows,
  mySqlHasRowAlias,
} from '../../utils/knexUtils';
import { after } from '../../utils/promiseUtils';
import { getQueryProps } from '../../model/modelQueryProps';
import { patchCompiler, type KnexCompiler } from '../compilerPatches';
import { hasFiltersToApply } from '../filters';
import { WhereSelector } from '../whereScopes';
import type { KnexBuilder, Model, OperationOptions, QueryBuilder } from './types';

class MergeOperation extends QueryBuilderOperation {
  declare model: Model | null;
  declare args: unknown[] | null;
  // The `AUTO_INCREMENT` id property on MySQL, which gives an id to the rows with 0 in it,
  // see `isZero()`. Only looked up when a row has 0 in its id.
  declare numberedProp: string | null;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);
    this.model = null;
    this.args = null;
    this.numberedProp = null;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    // `merge('title')`, as `onConflict('id')` takes one column too. knex took a string for
    // no argument, and updated all the columns of the insert.
    this.args = isString(args[0]) ? [[args[0]]] : args;

    if (!isEmpty(args) && isObject(args[0]) && !Array.isArray(args[0])) {
      const json = args[0];
      const modelClass = builder.$$fields.modelClass;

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

    return after(this.findNumberedProp(builder, insertOp), () =>
      after(insertOp.prepareMySqlMerge(builder, this.updatesId(builder, insertOp)), () => result),
    );
  }

  // Reads the id columns once per knex instance, and only when a row has 0 in one.
  findNumberedProp(builder: QueryBuilder, { models }: InsertOperation): void | PromiseLike<void> {
    this.numberedProp = null;
    const idProps = builder.$$fields.modelClass.getIdPropertyArray();
    const zeroProps = idProps.filter((prop) => models.some((model) => isZero(model[prop])));

    if (this.updatesAll && zeroProps.length !== 0) {
      return after(findAutoIncrementProperty(builder, zeroProps), (prop) => {
        this.numberedProp = prop;
      });
    }
  }

  // `merge()`, which updates the columns of the insert.
  get updatesAll(): boolean {
    return this.model === null && (this.args as unknown[])[0] === undefined;
  }

  // The arguments for knex's `merge()`. Without arguments, it updates the columns of the
  // insert. This leaves out an id that the database gives to one of the rows, because it has
  // none, null, or 0 on MySQL: an existing row would get that id, and the rows that relate
  // to it would lose it.
  mergeArgs(builder: QueryBuilder, insertOp: InsertOperation | null): unknown[] {
    const args = this.args as unknown[];

    if (!this.updatesAll || insertOp === null) {
      return args;
    }

    const modelClass = builder.$$fields.modelClass;
    const idProps = modelClass.getIdPropertyArray();
    const idColumns = modelClass.getIdColumnArray();
    const isGenerated = (id: unknown, prop: string): boolean =>
      id === undefined || id === null || (prop === this.numberedProp && isZero(id));
    const idOf = (model: Model, prop: string): unknown =>
      model[prop] === undefined ? getQueryProps(model)?.[prop] : model[prop];
    const { models } = insertOp;

    // Most upserts have no id at all, or one in every row.
    if (
      !idProps.some(
        (prop) =>
          models.some((model) => isGenerated(idOf(model, prop), prop)) &&
          models.some((model) => idOf(model, prop) !== undefined),
      )
    ) {
      return args;
    }

    const rows = insertOp.rowsToInsert(builder);
    const columns = new Set(
      rows.flatMap((row) => Object.keys(row).filter((column) => row[column] !== undefined)),
    );
    const updated = [...columns].filter((column) => {
      const prop = idProps[idColumns.indexOf(column)];
      return prop === undefined || !rows.some((row) => isGenerated(row[column], prop));
    });

    // An update needs a column.
    return updated.length === 0 ? args : [updated];
  }

  // Whether an existing row gets the id of the inserted one.
  updatesId(builder: QueryBuilder, insertOp: InsertOperation): boolean {
    if (this.model !== null) {
      return this.model.$hasId();
    }

    const [updates] = this.mergeArgs(builder, insertOp);
    return !Array.isArray(updates) || updates.includes(builder.$$fields.modelClass.getIdColumn());
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    if (!isFunction(knexBuilder.merge)) {
      throw new Error('merge method can only be chained right after onConflict method');
    }

    const insertOp = findInsertOperation(builder);
    // An `AUTO_INCREMENT` id column on MySQL. See `prepareMySqlMerge()`.
    const idColumn = insertOp !== null ? insertOp.mergeIdColumn : null;
    const args = this.mergeArgs(builder, insertOp);

    if (builder.has(WhereSelector)) {
      return this.buildMergeWhere(knexBuilder, builder, insertOp, idColumn, args);
    }

    if (this.usesRowAlias(builder)) {
      // knex's `onConflict()` returns a builder of its own, whose `merge()`
      // returns the query.
      const query = knexBuilder.merge(...args);
      const id = idColumn !== null ? { column: idColumn, table: builder.tableName() } : null;
      patchCompiler(query, (compiler) => mergeFromRowAlias(compiler, id));
      return query;
    }

    return this.buildMerge(knexBuilder, builder, insertOp, idColumn, args);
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

  // A merge with a `where()`, or with the conditions of `filters()`, which leaves the
  // rows alone that don't meet them.
  buildMergeWhere(
    knexBuilder: KnexBuilder,
    builder: QueryBuilder,
    insertOp: InsertOperation | null,
    idColumn: string | null,
    args: unknown[],
  ): KnexBuilder {
    const query = this.buildMerge(knexBuilder, builder, insertOp, idColumn, args);
    const knex = builder.knex();

    if (isMySql(knex)) {
      if (builder.has(/returning/) && mariaDbReturnsInsertedRows(knex)) {
        throw new Error(
          'returning() of a merge() with where() or filters() is not supported on MariaDB, which would also return the rows that they leave alone',
        );
      }

      patchCompiler(query, (compiler) => mergeIfWhere(compiler, idColumn));
    } else if (isPostgres(knex) && hasFiltersToApply(builder)) {
      patchCompiler(query, compareExistingRow);
    }

    return query;
  }

  buildMerge(
    knexBuilder: KnexBuilder,
    builder: QueryBuilder,
    insertOp: InsertOperation | null,
    idColumn: string | null,
    args: unknown[],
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
      const [updates] = args;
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

    return knexBuilder.merge(...args);
  }

  toFindOperation(): QueryBuilderOperation | null {
    return null;
  }

  clone(): this {
    const clone = super.clone();
    clone.model = this.model;
    clone.args = this.args;
    clone.numberedProp = this.numberedProp;
    return clone;
  }
}

// The name of the row that an upsert tried to insert, in the SQL of MySQL 8.0.19+,
// the same as postgres and SQLite call it. Quoted here, as `??` would convert it
// with an identifier mapping like `knexSnakeCaseMappers({ upperCase: true })`.
const ROW_ALIAS = '`excluded`';

interface MySqlCompiler extends KnexCompiler {
  bindings: unknown[];
  _merge(updates: unknown, insert: unknown): string;
  _prepInsert(insert: unknown): { columns: string[] } | string;
  _prepUpdate(updates: Record<string, unknown>): string[];
  where(): string | undefined;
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

// `on duplicate key update` has no `where` on MySQL, and knex throws for one. So each
// update has the condition: `a = if(<condition>, values(a), a)`.
//
// MySQL sets the columns from left to right, and the condition of the next one reads the
// values that are set by then. A row that doesn't meet it stays as it is, in any order.
// For one that does, a column that the condition reads has to be the last one.
function mergeIfWhere(knexCompiler: KnexCompiler, idColumn: string | null): void {
  const compiler = knexCompiler as MySqlCompiler;
  const { _merge: merge, where } = compiler;

  compiler._merge = function (this: MySqlCompiler, updates: unknown, insert: unknown): string {
    // Each call of `where()` adds its bindings, so that they are in the order of the SQL.
    const conditionSql = () => where.call(this)?.slice('where '.length) ?? '';
    const { length } = this.bindings;
    const condition = conditionSql();
    this.bindings.length = length;

    if (condition === '') {
      return merge.call(this, updates, insert);
    }

    const values = mergedValues(this, updates, insert);
    const isRead = (column: string) =>
      // `id = LAST_INSERT_ID(id)` doesn't change the id.
      column !== idColumn && readsColumn(condition, identifierOf(this, column));
    const names = Object.keys(values).filter((column) => values[column] !== undefined);
    const readColumns = names.filter(isRead);

    if (readColumns.length > 1) {
      throw new Error(
        `merge() can't update ${readColumns.join(' and ')} together on MySQL, as its where() or filters() read them. ` +
          'Give it the columns to update without them, like merge([columns])',
      );
    }

    const assignments = [...names.filter((column) => !isRead(column)), ...readColumns].map(
      (column) => {
        const sql = conditionSql();
        const name = identifierOf(this, column);
        const [assignment] = this._prepUpdate({ [column]: values[column] });

        return `${name} = if(${sql}, ${assignment.slice(name.length + ' = '.length)}, ${name})`;
      },
    );

    return ` on duplicate key update ${assignments.join(', ')}`;
  };

  compiler.where = () => '';
}

// The values of `merge()`, `merge([columns])` or `merge({ column: value })`.
function mergedValues(
  compiler: MySqlCompiler,
  updates: unknown,
  insert: unknown,
): Record<string, unknown> {
  if (isPlainObject(updates)) {
    return updates;
  }

  const prepared = Array.isArray(updates) ? null : compiler._prepInsert(insert);

  if (typeof prepared === 'string') {
    throw new Error('merge() of an insert of raw SQL needs the updates, like merge([columns])');
  }

  const columns = prepared === null ? (updates as string[]) : prepared.columns;
  return Object.fromEntries(
    columns.map((column) => [column, compiler.client.raw('values(??)', [column])]),
  );
}

// `??` converts the column with an identifier mapping, as knex does for the updates.
function identifierOf(compiler: MySqlCompiler, column: string): string {
  return String(compiler.client.raw('??', [column]));
}

// The names and the strings of a condition: `a`, 'a', "a" and a.
const SQL_TOKENS = /`(?:[^`]|``)*`|'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|[\w$\u0080-\uffff]+/g;

// Whether the SQL of a condition reads the column `name`, a quoted one. The SQL of a
// `whereRaw()` can have it without quotes, and MySQL ignores the case of a column. A name
// before a `.` is a table, and one before a `(` a function. With `ANSI_QUOTES`, a name can be
// in double quotes.
function readsColumn(sql: string, name: string): boolean {
  const column = unquoted(name);

  for (const { 0: token, index } of sql.matchAll(SQL_TOKENS)) {
    if (token[0] === "'" || unquoted(token) !== column) {
      continue;
    }

    const next = sql.slice(index + token.length).trimStart()[0];

    if (next !== '.' && (next !== '(' || token[0] === '`')) {
      return true;
    }
  }

  return false;
}

function unquoted(name: string): string {
  const quote = name[0];
  const text =
    quote === '`' || quote === '"' ? name.slice(1, -1).replaceAll(quote + quote, quote) : name;
  return text.toLowerCase();
}

// On postgres, a column alone is ambiguous in the `where` of a conflict: the table has it,
// and so has the row in `excluded`. The filters of a model class are written for all of its
// queries, so they get a table with the existing row only.
function compareExistingRow(knexCompiler: KnexCompiler): void {
  const compiler = knexCompiler as KnexCompiler & {
    tableName: string;
    where(): string | undefined;
  };
  const { where } = compiler;

  compiler.where = function (this: typeof compiler): string {
    const sql = where.call(this);

    if (!sql) {
      return '';
    }

    const table = this.tableName;
    // Without the schema.
    const name = /"(?:[^"]|"")*"$/.exec(table)?.[0] ?? table;
    return `where exists (select 1 from (select ${table}.*) as ${name} ${sql})`;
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
