/* global BigInt */

import { QueryBuilderOperation } from './QueryBuilderOperation';
import { callStaticBeforeHook, callStaticAfterHook, hasStaticHook } from '../StaticHookArguments';
import { getModel } from '../../model/getModel';
import { after, mapAfterAllReturn } from '../../utils/promiseUtils';
import {
  driverParsesJson,
  getDialect,
  isSqlite,
  isMySql,
  mariaDbReturnsInsertedRows,
} from '../../utils/knexUtils';
import { isObject, isString } from '../../utils/objectUtils';
import type { KnexBuilder, Model, ModelOptions, OperationOptions, QueryBuilder } from './types';
import { removeOverriddenValues } from '../../model/modelQueryProps';
import {
  readDatabaseRows,
  readsJsonStrings,
  readsParsedJson,
} from '../../model/modelJsonAttributes';

// The id of an inserted row as the database driver returns it.
type InsertedId = number | bigint | string;

// `@@auto_increment_increment` for each MySQL knex instance, keyed by the knex config,
// which transactions share with the knex they were started from. `CHANGES` on a
// Galera cluster, and `PER_CONNECTION` on a member of a MySQL group.
const autoIncrementIncrements = new WeakMap<object, number>();

// A Galera cluster sets `@@auto_increment_increment` to its number of nodes, and
// again whenever a node joins or leaves (`wsrep_auto_increment_control`).
const CHANGES = 0;

// MySQL's Group Replication sets the global `@@auto_increment_increment` to 7
// when a running group is switched to multi-primary mode, and back to 1. Open
// connections keep the value they started with, so a pool can have both kinds.
const PER_CONNECTION = -1;

// `@@auto_increment_increment` of the connections to a member of a MySQL group.
const connectionIncrements = new WeakMap<object, number>();

// Whether a column of a table is `AUTO_INCREMENT`, for each MySQL knex instance
// like `autoIncrementIncrements`, keyed by the table and the column.
const autoIncrementColumns = new WeakMap<object, Map<string, boolean>>();

// Whether a table is InnoDB, for each MySQL knex instance like
// `autoIncrementIncrements`, keyed by the table.
const innoDbTables = new WeakMap<object, Map<string, boolean>>();

// Base class for all insert operations.
// Whether the rows that an insert returned are merged to its models while
// reading the rows of its driver, see `readDatabaseRows()`: if its class has
// JSON attributes that allow strings, its driver returns JSON columns parsed,
// and the merge doesn't run inside the read already. The merge stays in
// `onAfter1()`: moved out of it into a function of its own, inserts that
// return rows, like postgres graph inserts, ran 1.2% more instructions.
function mergesWhileReading(builder: QueryBuilder): boolean {
  return (
    readsJsonStrings(builder.modelClass()) &&
    !readsParsedJson() &&
    driverParsesJson(builder.unsafeKnex())
  );
}

// Calls the `onAfter1()` of `InsertOperation` itself: `op.onAfter1()` would
// be the one of a subclass, like a many-to-many insert, whose work would run
// twice, which inserted the join row twice.
function mergeWhileReading(
  op: InsertOperation,
  args: { builder: QueryBuilder; ret: unknown },
): Model[] | PromiseLike<Model[]> {
  return InsertOperation.prototype.onAfter1.call(op, args.builder, args.ret);
}

// The models of a SQLite insert that have the same columns, and their rows.
interface ColumnGroup {
  models: Model[];
  rows: Record<string, unknown>[];
}

class InsertOperation extends QueryBuilderOperation {
  // `null` until `onAdd()`, which runs before all the other hooks.
  declare models: Model[];
  declare isArray: boolean;
  declare modelOptions: ModelOptions;
  declare autoIncrementIncrement: number | null;
  // False when the caller has run the `$beforeInsert()` hooks of the models
  // already. A MySQL graph insert does, to see the ids that the hooks set
  // before it splits the rows into inserts, see `GraphInsertAction`.
  declare callInstanceBeforeInsert: boolean;
  // The id column that `merge()` reads the id of an existing row from on MySQL.
  // See `prepareMySqlMerge()`.
  declare mergeIdColumn: string | null;
  // The id property that MySQL's insert id belongs to, for a composite id whose
  // `AUTO_INCREMENT` column is the only one the models don't have a value for.
  // See `prepareMySqlCompositeInsertId()`.
  declare insertIdProperty: string | null;
  // Whether a MariaDB insert reads its rows back with a `returning` clause, for
  // the ids that the insert id can't give. See `prepareMySqlInsertIds()`.
  declare returnsRows: boolean;
  // The rows of a SQLite insert, grouped by their columns, when they don't all
  // have the same ones. Each group is a statement, see `onAfterBuild()`.
  declare columnGroups: ColumnGroup[] | null;
  // The group of the statement being built.
  declare columnGroup: ColumnGroup | null;
  // The rows of a SQLite insert whose rows all have the same columns, which
  // `onAfterBuild()` made, for `onBuildKnex()`.
  declare databaseRows: Record<string, unknown>[] | null;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);

    this.models = null!;
    this.isArray = false;
    this.modelOptions = Object.assign({}, this.opt.modelOptions || {});
    this.autoIncrementIncrement = null;
    this.callInstanceBeforeInsert = true;
    this.mergeIdColumn = null;
    this.insertIdProperty = null;
    this.returnsRows = false;
    this.columnGroups = null;
    this.columnGroup = null;
    this.databaseRows = null;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    const json = args[0];
    const modelClass = builder.modelClass();

    this.isArray = Array.isArray(json);
    this.models = modelClass.ensureModelArray(json, this.modelOptions);

    // Only an insert of more rows on SQLite, or on a database not known yet,
    // gets the hooks that group its rows by their columns, see
    // `groupSqliteColumns()`. On the prototype, they sent every insert through
    // the slower path of queries with `onAfterBuild` hooks: 20% more
    // instructions for an insert of one row on postgres.
    if (this.models.length > 1) {
      const knex = builder.unsafeKnex();

      if (knex === null || isSqlite(knex)) {
        this.onAfterBuild = this.groupSqliteColumns;
        this.queryBatches = this.insertColumnGroupBatches;
        this.hooksPerInstance();
      }
    }

    return true;
  }

  // Returns synchronously when no hook returns a promise and no query is
  // needed, so that the query doesn't wait for promises it doesn't need.
  onBefore2(builder: QueryBuilder, result: unknown): unknown {
    const hooks = this.callInstanceBeforeInsert
      ? callBeforeInsert(builder, this.models)
      : callStaticBeforeHook(builder, 'beforeInsert');
    // The query properties are written over the values that the hooks set,
    // when there are hooks that may have set any.
    const maybePromise = this.hasBeforeInsertHooks(builder)
      ? after(hooks, () => {
          for (const model of this.models) {
            removeOverriddenValues(model);
          }
        })
      : hooks;

    if (
      (this.models.length > 1 || Array.isArray(builder.modelClass().getIdColumn())) &&
      isMySql(builder.knex())
    ) {
      return after(
        after(maybePromise, () => this.prepareMySqlInsertIds(builder)),
        () => result,
      );
    }

    return after(maybePromise, () => result);
  }

  hasBeforeInsertHooks(builder: QueryBuilder): boolean {
    const model = this.models[0];

    return (
      (this.callInstanceBeforeInsert &&
        !!model &&
        model.$beforeInsert !== getModel().prototype.$beforeInsert) ||
      hasStaticHook(builder.modelClass(), 'beforeInsert')
    );
  }

  // MySQL returns insert ids instead of rows. Prepares what's needed to set
  // them on the models in `onAfter1()`.
  //
  // MariaDB can return the rows of an insert, see `mariaDbReturnsInsertedRows()`.
  // That's used where the ids can't be had from the insert id: `returnsRows` is
  // set, and `onBuildKnex()` adds the `returning` clause. The other inserts keep
  // the insert id, which the driver can return as another type than the id
  // column of a row (a BigInt by default).
  prepareMySqlInsertIds(builder: QueryBuilder): void | PromiseLike<void> {
    this.returnsRows = false;

    if (!Array.isArray(builder.modelClass().getIdColumn())) {
      return this.prepareMySqlBatchInsert(builder);
    }

    return after(this.prepareMySqlCompositeInsertId(builder), () => {
      // The insert id isn't the missing part of the id: with `onConflict()`,
      // or it's no `AUTO_INCREMENT` column, or the models miss different parts,
      // or the table numbers the rows of a multi-row insert in several sequences.
      if (
        this.insertIdProperty === null &&
        !this.models.every((model) => model.$hasId()) &&
        mariaDbReturnsInsertedRows(builder.knex())
      ) {
        this.returnsRows = true;
        return;
      }

      return this.models.length > 1 ? this.prepareMySqlBatchInsert(builder) : undefined;
    });
  }

  // MySQL returns the value of the `AUTO_INCREMENT` column as the insert id. For
  // a composite id, that's the id of the models when the `AUTO_INCREMENT` column
  // is the only id column they don't have a value for, the same one for every
  // model. Not with `onConflict()`, which may skip or update rows.
  // The ids of a multi-row insert are only computed on InnoDB tables, see
  // `isMySqlInnoDb()`.
  // Reads the columns and the engine of each table once per knex instance, like
  // `prepareMySqlMerge()`, and returns synchronously after that.
  prepareMySqlCompositeInsertId(builder: QueryBuilder): void | PromiseLike<void> {
    this.insertIdProperty = null;

    if (builder.has(/onConflict/)) {
      return;
    }

    return after(findMySqlInsertIdProperty(builder, this.models), (prop) => {
      this.insertIdProperty = prop;
    });
  }

  // MySQL only returns the id of the first row of a multi-row insert. InnoDB
  // gives the rows of one multi-row VALUES insert consecutive ids (in every
  // `innodb_autoinc_lock_mode`), so the other ids can be computed from it and
  // `@@auto_increment_increment`.
  // Only queries `@@auto_increment_increment` once per knex instance, and
  // returns synchronously after that. On a Galera cluster, where it changes, it
  // queries it for every insert, or lets MariaDB return the ids. On a member of a
  // MySQL group, it queries it once per connection.
  prepareMySqlBatchInsert(builder: QueryBuilder): void | Promise<void> {
    const withId = this.models.filter((model) => model.$hasId()).length;

    if (withId === this.models.length) {
      return;
    }

    // The ids can't be computed when only some rows have one, and `onConflict()`
    // may skip or update rows.
    if ((withId > 0 || builder.has(/onConflict/)) && mariaDbReturnsInsertedRows(builder.knex())) {
      this.returnsRows = true;
      return;
    }

    if (withId > 0) {
      throw new Error(
        `batch insert on MySQL can't return ids when only some rows have an id. Set the id on all rows or none.`,
      );
    }

    if (Array.isArray(builder.modelClass().getIdColumn()) && this.insertIdProperty === null) {
      return;
    }

    const knex = builder.knex();
    const increment = autoIncrementIncrements.get(knex.client.config);

    if (increment === CHANGES && mariaDbReturnsInsertedRows(knex)) {
      this.returnsRows = true;
      return;
    }

    if (increment === PER_CONNECTION) {
      this.readIncrementOfConnection(builder);
      return;
    }

    if (increment !== undefined && increment !== CHANGES) {
      this.autoIncrementIncrement = increment;
      return;
    }

    return readServerVariables(knex).then((variables) => {
      if (variables.get('group_replication_group_name')) {
        autoIncrementIncrements.set(knex.client.config, PER_CONNECTION);
        this.readIncrementOfConnection(builder);
        return;
      }

      const increment = Number(variables.get('auto_increment_increment'));
      const changes = variables.get('wsrep_on') === 'ON';

      autoIncrementIncrements.set(knex.client.config, changes ? CHANGES : increment);
      this.autoIncrementIncrement = increment;
    });
  }

  // Reads `@@auto_increment_increment` of the connection that the insert runs on,
  // just before it, unless an earlier insert has read it.
  readIncrementOfConnection(builder: QueryBuilder): void {
    const knex = builder.knex();

    builder._onConnection = async (connection) => {
      let increment = connectionIncrements.get(connection);

      if (increment === undefined) {
        const variables = await readServerVariables(knex, connection);
        increment = Number(variables.get('auto_increment_increment'));
        connectionIncrements.set(connection, increment);
      }

      this.autoIncrementIncrement = increment;
    };
  }

  // MySQL reports the id of the existing row for `insert().onConflict().merge()`
  // only when the merge changed it, and `0` when it didn't. With
  // `id = LAST_INSERT_ID(id)` in the `on duplicate key update` clause, which
  // `MergeOperation` adds, it always reports the id. The assignment doesn't
  // change the row. It's only added to an `AUTO_INCREMENT` id column:
  // `LAST_INSERT_ID()` converts its argument to an integer, so it would
  // overwrite other ids, like a `uuid()` default. And only for a single model
  // without an id: the ids of a multi-row merge can't be told apart.
  // Reads the columns of each table once per knex instance, and returns
  // synchronously after that. Called by `MergeOperation.onBefore2()`, after the
  // `$beforeInsert()` hooks, so that only upserts pay for it.
  prepareMySqlMerge(builder: QueryBuilder): void | PromiseLike<void> {
    const idColumn = builder.modelClass().getIdColumn();
    this.mergeIdColumn = null;

    if (this.models.length !== 1 || typeof idColumn !== 'string' || this.models[0].$hasId()) {
      return;
    }

    return after(isMySqlAutoIncrement(builder, idColumn), (isAutoIncrement) => {
      this.mergeIdColumn = isAutoIncrement ? idColumn : null;
    });
  }

  // Whether the insert gets a `returning` clause for the ids when the user
  // hasn't given it one. Without the clause, SQLite returns the rowid of the
  // last row, which is the id only if the id column is the rowid (`integer
  // primary key`). A table with another key, like a text id with a default,
  // would give the model the rowid. That isn't needed if every row has an id.
  // MySQL has no `returning` clause. MariaDB has one, see
  // `prepareMySqlInsertIds()`.
  returnsIds(knex: unknown): boolean {
    return isMySql(knex)
      ? this.returnsRows
      : !isSqlite(knex) || !this.models.every((model) => model.$hasId());
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const knex = builder.knex();

    if (!builder.has(/returning/)) {
      if (this.returnsIds(knex)) {
        // If the user hasn't specified a `returning` clause, we make sure
        // that at least the identifier is returned. SQLite only returns the
        // id of the last row without one. With `onConflict()` the conflict
        // columns are returned too, so that the returned rows can be matched
        // to the models when some of the rows are ignored.
        knexBuilder = knexBuilder.returning(getDefaultReturning(builder));
      } else if (isSqlite(knex) && builder.has('onConflict')) {
        // Without a `returning` clause, SQLite returns the id of the last
        // inserted row, which belongs to a previous insert if the row was
        // ignored. Use `returning` to find out what was actually inserted.
        knexBuilder = knexBuilder.returning(getDefaultReturning(builder));
      }
    }

    const rows =
      this.columnGroup?.rows ??
      this.databaseRows ??
      this.models.map((model) => model.$toDatabaseJson(builder));

    return knexBuilder.insert(rows);
  }

  // SQLite has no `DEFAULT` in the values of an insert, so knex writes `NULL`
  // for a column that some of the rows leave out, with `useNullAsDefault`, and
  // throws without it. A column with a default then got `NULL` instead, or the
  // insert failed on `not null`. The rows are grouped by their columns here,
  // after the `$beforeInsert()` hooks, and each group is a statement of its
  // own, see `insertColumnGroupBatches()`. The `onAfterBuild` hook of the
  // inserts that `onAdd()` gives it.
  groupSqliteColumns(builder: QueryBuilder): void {
    this.columnGroups = null;
    this.databaseRows = null;

    if (this.models.length < 2 || !isSqlite(builder.knex())) {
      return;
    }

    const groups = new Map<string, ColumnGroup>();

    for (const model of this.models) {
      const row = model.$toDatabaseJson(builder) as Record<string, unknown>;
      const columns = Object.keys(row)
        .filter((column) => row[column] !== undefined)
        .join('\u0001');
      const group = groups.get(columns);

      if (group === undefined) {
        groups.set(columns, { models: [model], rows: [row] });
      } else {
        group.models.push(model);
        group.rows.push(row);
      }
    }

    if (groups.size > 1) {
      this.columnGroups = [...groups.values()];
    } else {
      this.databaseRows = groups.values().next().value!.rows;
    }
  }

  // The `queryBatches` hook of the inserts that `onAdd()` gives it.
  insertColumnGroupBatches(): Iterable<unknown> | null {
    return this.columnGroups === null ? null : this.insertColumnGroups(this.columnGroups);
  }

  *insertColumnGroups(groups: ColumnGroup[]): Generator<ColumnGroup> {
    try {
      for (const group of groups) {
        this.columnGroup = group;
        yield group;
      }
    } finally {
      this.columnGroup = null;
    }
  }

  // The subclasses may be async.
  onAfter1(builder: QueryBuilder, ret: unknown): Model[] | PromiseLike<Model[]> {
    if (this.columnGroups !== null) {
      return this.mergeColumnGroups(builder, ret, this.columnGroups);
    }

    if (!Array.isArray(ret) || !ret.length || ret === this.models) {
      // Early exit if there is nothing to do.
      return this.models;
    }

    // The returned rows of a class whose JSON attributes allow strings are
    // merged while reading the rows of the driver, see `mergesWhileReading()`.
    if (isObject(ret[0]) && mergesWhileReading(builder)) {
      return readDatabaseRows(builder.unsafeKnex(), mergeWhileReading, this, { builder, ret });
    }

    const isOnConflict = builder.has('onConflict');

    if (isObject(ret[0])) {
      if (isOnConflict && ret.length !== this.models.length) {
        // With `onConflict()`, ignored rows (and rows not updated because of a
        // `where` clause after `merge()`) are not returned, so the returned rows
        // can't be merged to the models based on their position.
        mergeMatchingRows(
          builder,
          this.models,
          ret as Record<string, unknown>[],
          // Without a `returning` clause of the user, a MariaDB insert that can't
          // match its rows leaves the models without ids, as before it read them.
          isMySql(builder.knex()) && !builder.has(/returning/),
        );
      } else if (this.models.length > 1 && !isOnConflict && mergesRowsById(builder)) {
        mergeRowsById(builder, this.models, ret as Record<string, unknown>[]);
      } else {
        // If the user specified a `returning` clause the result may be an array of objects.
        // Merge all values of the objects to our models.
        for (let i = 0, l = this.models.length; i < l; ++i) {
          this.models[i].$setDatabaseJson(ret[i]);
        }
      }
    } else {
      this.setInsertIds(builder, ret as InsertedId[], isOnConflict);
    }

    return this.models;
  }

  // The returned rows of the statements of `columnGroups` follow each other,
  // so they are merged into the models in the order of the groups. The models
  // are returned in the order they were given.
  mergeColumnGroups(
    builder: QueryBuilder,
    ret: unknown,
    groups: ColumnGroup[],
  ): Model[] | PromiseLike<Model[]> {
    const models = this.models;
    const restore = (): Model[] => {
      this.models = models;
      return models;
    };

    this.columnGroups = null;
    this.models = groups.flatMap((group) => group.models);

    try {
      // Not `this.onAfter1()`, which would run the work of a subclass twice.
      return after(InsertOperation.prototype.onAfter1.call(this, builder, ret), restore);
    } catch (err) {
      restore();
      throw err;
    }
  }

  // MySQL and SQLite return the ids of the inserted rows instead of the rows.
  // This is kept out of `onAfter1()`: a larger `onAfter1()` made the inserts
  // that return rows, like postgres batch inserts, run 1% more instructions.
  setInsertIds(builder: QueryBuilder, ret: InsertedId[], isOnConflict: boolean): void {
    if (builder.modelClass().getIdColumn() === null) {
      // The insert ids that MySQL and SQLite return belong to no column of a
      // model without an `idColumn`, which `$id()` would set as a property
      // named "null" (#2305).
      return;
    }

    if (ret.length === 1 && this.models.length > 1) {
      this.setMySqlBatchInsertIds(builder, ret[0]);
      return;
    }

    if (this.insertIdProperty !== null) {
      // The insert id of one row with a composite id. `0` means that MySQL
      // didn't generate one.
      if (ret[0]) {
        this.models[0][this.insertIdProperty] = ret[0];
      }

      return;
    }

    // If the return value is not an array of objects, we assume it is an array of identifiers.
    for (let i = 0, l = this.models.length; i < l; ++i) {
      const model = this.models[i];

      // Don't set the id if the model already has one. MySQL and Sqlite don't return the correct
      // primary key value if the id is not generated in db, but given explicitly. With
      // `onConflict()`, MySQL returns `0` for ignored rows, which is not a valid id.
      if (!model.$id() && !(isOnConflict && !ret[i])) {
        model.$id(ret[i]);
      }
    }
  }

  setMySqlBatchInsertIds(builder: QueryBuilder, firstId: InsertedId): void {
    const increment = this.autoIncrementIncrement;

    // `onConflict()` may skip or update rows, which breaks the id sequence.
    if (increment === null || builder.has(/onConflict/) || !firstId) {
      return;
    }

    const prop = this.insertIdProperty;

    for (let i = 0, l = this.models.length; i < l; ++i) {
      const id = addToId(firstId, i * increment);

      if (prop === null) {
        this.models[i].$id(id);
      } else {
        this.models[i][prop] = id;
      }
    }
  }

  onAfter2(builder: QueryBuilder, models: Model[]): unknown {
    const result = this.isArray ? models : models[0] || null;
    return callAfterInsert(builder, this.models, result);
  }

  toFindOperation(): QueryBuilderOperation | null {
    return null;
  }

  clone(): this {
    const clone = super.clone();

    clone.models = this.models;
    clone.isArray = this.isArray;
    clone.autoIncrementIncrement = this.autoIncrementIncrement;
    clone.callInstanceBeforeInsert = this.callInstanceBeforeInsert;
    clone.mergeIdColumn = this.mergeIdColumn;
    clone.insertIdProperty = this.insertIdProperty;
    clone.returnsRows = this.returnsRows;
    clone.columnGroups = null;
    clone.columnGroup = null;
    clone.databaseRows = null;

    return clone;
  }
}

// The variables of a MySQL or MariaDB server that tell how far apart the ids of
// a batch insert are, by their names. MySQL returns no row for `wsrep_on`, and
// only a server with the Group Replication plugin has the name of a group, which
// is empty until it's set.
async function readServerVariables(knex: any, connection?: object): Promise<Map<string, string>> {
  const query = knex.raw(
    "show variables where `Variable_name` in ('auto_increment_increment', 'wsrep_on', 'group_replication_group_name')",
  );

  if (connection !== undefined) {
    query.connection(connection);
  }

  const [rows] = await query;

  // Not by the names of the columns, which the `postProcessResponse` of the knex
  // config can change.
  return new Map(rows.map((row: object) => Object.values(row) as [string, string]));
}

// The id property that MySQL's insert id belongs to, for models with a
// composite id: the one id column that none of the models has a value for, when
// it's `AUTO_INCREMENT`. `null` when the models miss different columns, or one
// of them has the whole id, or the ids of several rows can't be computed from
// the first one (see `isMySqlInnoDb()`). Graph inserts ask this before they put
// rows without ids in one insert, see `GraphInsertAction`.
// Returns synchronously after the first lookup of a table.
function findMySqlInsertIdProperty(
  builder: QueryBuilder,
  models: Model[],
): string | null | PromiseLike<string | null> {
  const modelClass = builder.modelClass();
  const props = modelClass.getIdPropertyArray();
  let missing = -1;

  for (const model of models) {
    let missingOfModel = -1;

    for (let i = 0; i < props.length; ++i) {
      const value = model[props[i]];

      if (value !== undefined && value !== null) {
        continue;
      }

      if (missingOfModel !== -1) {
        return null;
      }

      missingOfModel = i;
    }

    // A model with the whole id, or one that misses another column than the
    // models before it.
    if (missingOfModel === -1 || (missing !== -1 && missing !== missingOfModel)) {
      return null;
    }

    missing = missingOfModel;
  }

  if (missing === -1) {
    return null;
  }

  const prop = props[missing];
  const column = (modelClass.getIdColumn() as string[])[missing];

  return after(isMySqlAutoIncrement(builder, column), (isAutoIncrement) => {
    if (!isAutoIncrement) {
      return null;
    }

    if (models.length === 1) {
      return prop;
    }

    return after(isMySqlInnoDb(builder), (isInnoDb) => (isInnoDb ? prop : null));
  });
}

// Whether the column of the builder's table is `AUTO_INCREMENT` on MySQL.
// Reads the columns of each table once per knex instance, and returns
// synchronously after that.
function isMySqlAutoIncrement(builder: QueryBuilder, idColumn: string): boolean | Promise<boolean> {
  const knex = builder.knex();
  // The table in the schema of `withSchema()`, as `columnInfo()` reads it.
  const schema = (builder.internalOptions() as { schema?: string }).schema;
  const table = schema ? `${schema}.${builder.tableName()}` : builder.tableName();
  // The name of the column in the database, after the identifier mapping of
  // the knex config, like `knexSnakeCaseMappers()`, which `??` applies to the
  // table name.
  const wrapIdentifier = knex.client.config.wrapIdentifier;
  const column =
    typeof wrapIdentifier === 'function' ? wrapIdentifier(idColumn, (it: string) => it) : idColumn;
  const key = JSON.stringify([table, column]);
  let columns = autoIncrementColumns.get(knex.client.config);

  if (columns === undefined) {
    columns = new Map();
    autoIncrementColumns.set(knex.client.config, columns);
  }

  const isAutoIncrement = columns.get(key);

  if (isAutoIncrement !== undefined) {
    return isAutoIncrement;
  }

  return knex
    .raw('show columns from ?? where `Field` = ? and `Extra` like ?', [
      table,
      column,
      '%auto_increment%',
    ])
    .then(([rows]: any) => {
      const isAutoIncrement = rows.length === 1;
      columns.set(key, isAutoIncrement);
      return isAutoIncrement;
    });
}

// Whether the builder's table is InnoDB on MySQL. InnoDB numbers the rows of a
// table in one sequence, so the ids of a multi-row insert are consecutive. MyISAM
// and MariaDB's Aria can put `AUTO_INCREMENT` on the second column of a key,
// like `primary key (tenant, id)`, and number the rows of each tenant from 1:
// the ids of `[{ tenant: 1 }, { tenant: 2 }]` are both 1, and can't be computed
// from the first one. Reads the engine of each table once per knex instance,
// and returns synchronously after that.
function isMySqlInnoDb(builder: QueryBuilder): boolean | Promise<boolean> {
  const knex = builder.knex();
  const schema = (builder.internalOptions() as { schema?: string }).schema;
  const tableName = builder.tableName();
  const key = schema ? `${schema}.${tableName}` : tableName;
  let tables = innoDbTables.get(knex.client.config);

  if (tables === undefined) {
    tables = new Map();
    innoDbTables.set(knex.client.config, tables);
  }

  const isInnoDb = tables.get(key);

  if (isInnoDb !== undefined) {
    return isInnoDb;
  }

  const query = schema
    ? knex.raw('show table status from ?? where `Name` = ?', [schema, tableName])
    : knex.raw('show table status where `Name` = ?', [tableName]);

  return query.then(([rows]: any) => {
    const isInnoDb = rows.length === 1 && String(rows[0].Engine).toLowerCase() === 'innodb';
    tables.set(key, isInnoDb);
    return isInnoDb;
  });
}

// The id can be a string or a BigInt when the driver is configured to
// return big numbers that way.
function addToId(id: InsertedId, amount: number): InsertedId {
  if (typeof id === 'number') {
    return id + amount;
  } else if (typeof id === 'bigint') {
    return id + BigInt(amount);
  } else {
    return String(BigInt(id) + BigInt(amount));
  }
}

// SQLite and MariaDB return the rows of an insert in the order of the input,
// but don't promise to.
function mergesRowsById(builder: QueryBuilder): boolean {
  const dialect = getDialect(builder.knex());
  return dialect === 'sqlite3' || dialect === 'mysql' || dialect === 'mysql2';
}

// SQLite and MariaDB don't guarantee the order of the rows that `returning`
// returns. The rows of an insert are inserted in the order of the input though,
// and the rows without an id get increasing ids. So the rows of the models with
// an id are matched by that id, and the other rows, ordered by their ids, are
// merged into the models without an id in their order. Without a single numeric
// id column, the rows are merged by position.
function mergeRowsById(
  builder: QueryBuilder,
  models: Model[],
  rows: Record<string, unknown>[],
): void {
  const idColumnOrColumns = builder.modelClass().getIdColumn();
  const idColumn = typeof idColumnOrColumns === 'string' ? idColumnOrColumns : null;
  const isNumericId = (row: Record<string, unknown>): boolean =>
    typeof row[idColumn!] === 'number' || typeof row[idColumn!] === 'bigint';

  if (idColumn === null || rows.length !== models.length || !rows.every(isNumericId)) {
    for (let i = 0, l = models.length; i < l; ++i) {
      models[i].$setDatabaseJson(rows[i]);
    }

    return;
  }

  const modelsById = new Map<string, Model>();
  const modelsWithoutId: Model[] = [];

  for (const model of models) {
    if (model.$hasId()) {
      modelsById.set(String(model.$id()), model);
    } else {
      modelsWithoutId.push(model);
    }
  }

  const rowsWithoutModel: Record<string, unknown>[] = [];

  for (const row of rows) {
    const model = modelsById.get(String(row[idColumn]));

    if (model) {
      modelsById.delete(String(row[idColumn]));
      model.$setDatabaseJson(row);
    } else {
      rowsWithoutModel.push(row);
    }
  }

  rowsWithoutModel.sort((a, b) => {
    const idA = a[idColumn] as number | bigint;
    const idB = b[idColumn] as number | bigint;
    return idA < idB ? -1 : idA > idB ? 1 : 0;
  });

  for (let i = 0, l = modelsWithoutId.length; i < l; ++i) {
    if (rowsWithoutModel[i]) {
      modelsWithoutId[i].$setDatabaseJson(rowsWithoutModel[i]);
    }
  }
}

function getDefaultReturning(builder: QueryBuilder): string | string[] {
  const conflictColumns = getConflictColumns(builder);

  if (conflictColumns.length === 0) {
    // As before `onConflict()` support: a model without an id column (`null`)
    // was passed to `returning()` as is.
    return builder.modelClass().getIdColumn() as string | string[];
  }

  const idColumns = builder.modelClass().getIdColumnArray();
  const columns = Array.from(new Set(idColumns.concat(conflictColumns)));

  return columns.length === 1 ? columns[0] : columns;
}

function getConflictColumns(builder: QueryBuilder): string[] {
  // `onConflict` is a `KnexOperation`, which has `args`.
  const op = builder.findOperation('onConflict') as { args?: unknown[] } | null;

  if (!op) {
    return [];
  }

  const arg = op.args ? op.args[0] : undefined;
  const columns = Array.isArray(arg) ? arg : [arg];

  // Raw conflict targets (or no target at all) can't be used for matching.
  return columns.every(isString) ? (columns as string[]) : [];
}

// Merges the rows returned by an insert with `onConflict()` into the models with
// matching key values. Models whose rows were not returned are left untouched.
// Rows that can't be matched throw, or are skipped when `skipUnmatched` is set.
function mergeMatchingRows(
  builder: QueryBuilder,
  models: Model[],
  rows: Record<string, unknown>[],
  skipUnmatched: boolean,
): void {
  const jsons = models.map((model) => model.$toDatabaseJson(builder) as Record<string, unknown>);
  const idColumns = builder.modelClass().getIdColumnArray();

  // Use the conflict columns, or else the identifiers, to match the rows to
  // the models. The columns must be present in the input and the result.
  const keyColumns = [getConflictColumns(builder), idColumns].find((columns) => {
    return (
      columns.length > 0 &&
      columns.every((col) => {
        return (
          rows.every((row) => row[col] !== undefined) &&
          jsons.every((json) => json[col] !== undefined)
        );
      })
    );
  });

  if (!keyColumns) {
    if (skipUnmatched) {
      return;
    }

    throw createMatchError();
  }

  const createKey = (obj: Record<string, unknown>): string =>
    JSON.stringify(keyColumns.map((col) => normalizeKey(obj[col])));
  const indicesByKey = new Map<string, number[]>();

  jsons.forEach((json, index) => {
    const key = createKey(json);
    const indices = indicesByKey.get(key);

    if (indices) {
      indices.push(index);
    } else {
      indicesByKey.set(key, [index]);
    }
  });

  for (const row of rows) {
    const indices = indicesByKey.get(createKey(row));
    const index = indices ? indices.shift() : undefined;

    if (index === undefined) {
      if (skipUnmatched) {
        continue;
      }

      throw createMatchError();
    }

    models[index].$setDatabaseJson(row);
  }
}

function normalizeKey(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  } else if (isObject(value)) {
    return JSON.stringify(value);
  } else {
    return String(value);
  }
}

function createMatchError(): Error {
  return new Error(
    'Could not match the rows returned by an insert with `onConflict()` to the inserted models. ' +
      'Pass the conflict columns to `onConflict()` and make sure they are returned, or provide ' +
      'the identifiers of the inserted models.',
  );
}

function callBeforeInsert(builder: QueryBuilder, models: Model[]): unknown {
  const maybePromise = callInstanceBeforeInsert(builder, models);
  return after(maybePromise, () => callStaticBeforeHook(builder, 'beforeInsert'));
}

function callInstanceBeforeInsert(builder: QueryBuilder, models: Model[]): unknown {
  return mapAfterAllReturn(
    models,
    (model: Model) => model.$beforeInsert(builder.context()),
    models,
  );
}

function callAfterInsert(builder: QueryBuilder, models: Model[], result: unknown): unknown {
  const maybePromise = callInstanceAfterInsert(builder, models);
  return after(maybePromise, () => callStaticAfterHook(builder, 'afterInsert', result));
}

function callInstanceAfterInsert(builder: QueryBuilder, models: Model[]): unknown {
  return mapAfterAllReturn(models, (model: Model) => model.$afterInsert(builder.context()), models);
}

export { InsertOperation, findMySqlInsertIdProperty };
