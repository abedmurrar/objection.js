/* global BigInt */

import { contextOf } from '../queryMethods';
import { QueryBuilderOperation } from './QueryBuilderOperation';
import { callStaticBeforeHook, callStaticAfterHook, hasStaticHook } from '../StaticHookArguments';
import { getModel } from '../../model/getModel';
import { after, mapAfterAllReturn } from '../../utils/promiseUtils';
import { getConflictColumns, mergeMatchingRows } from './conflictRows';
import { hasMergeCondition } from '../filters';
import {
  driverParsesJson,
  getDialect,
  isKnexRaw,
  isSqlite,
  isMySql,
  mariaDbReturnsInsertedRows,
} from '../../utils/knexUtils';
import { asArray, chunk, isEmpty, isFunction, isObject } from '../../utils/objectUtils';
import type {
  KnexBuilder,
  Model,
  ModelClass,
  ModelOptions,
  OperationOptions,
  QueryBuilder,
} from './types';
import {
  getQueryProps,
  removeOverriddenQueryProps,
  removeOverriddenValues,
} from '../../model/modelQueryProps';
import { createWriteInput, renewModels } from './writeInput';
import type { WriteInput } from './writeInput';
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

// What a MySQL table gives a column that an insert leaves out.
interface MySqlColumn {
  // `null` when MySQL doesn't tell, see `toMySqlColumn()`.
  isAutoIncrement: boolean | null;
  // The SQL of the default, when that's a new UUID.
  uuidDefault: string | null;
  // Whether the database user may read the column, which `returning` needs.
  isReadable: boolean;
}

const UNKNOWN_COLUMN: MySqlColumn = {
  isAutoIncrement: null,
  uuidDefault: null,
  isReadable: false,
};

// `uuid()`, MariaDB's `uuid_v4()` and `uuid_v7()`, and `uuid_to_bin(uuid(), 1)` for a
// `BINARY(16)`. Other defaults aren't run, as they can depend on the row.
const UUID_SQL = /^(uuid(_v[47])?\(\)|uuid_to_bin\(uuid\(\)(, ?(0|1|true|false))?\))$/i;

// The most UUIDs that one query reads. A MySQL query can have 4096 columns.
const UUIDS_PER_QUERY = 1000;

// The id columns, for each MySQL knex instance like `autoIncrementIncrements`, keyed
// by the table and the column.
const mySqlColumns = new WeakMap<object, Map<string, MySqlColumn>>();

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
    readsJsonStrings(builder.$$fields.modelClass) &&
    !readsParsedJson() &&
    driverParsesJson(builder.$$fields.knex())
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
  declare input: WriteInput | null;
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
  // Whether MySQL's insert id is the id of the row. It isn't when the id column isn't
  // `AUTO_INCREMENT`: it's 0 then, or the value of another column that is.
  declare takesInsertId: boolean;
  // The models with the id 0 of a batch in which others have ids of the app, see
  // `setZeroIds()`.
  declare zeroIdModels: Model[] | null;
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
    this.input = null;
    this.isArray = false;
    this.modelOptions = Object.assign({}, this.opt.modelOptions || {});
    this.autoIncrementIncrement = null;
    this.callInstanceBeforeInsert = true;
    this.mergeIdColumn = null;
    this.insertIdProperty = null;
    this.takesInsertId = true;
    this.zeroIdModels = null;
    this.returnsRows = false;
    this.columnGroups = null;
    this.columnGroup = null;
    this.databaseRows = null;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    const json = args[0];
    const modelClass = builder.$$fields.modelClass;

    this.input = createWriteInput(args);
    this.isArray = Array.isArray(json);
    this.models = modelClass.ensureModelArray(json, this.modelOptions);

    // Only an insert of more rows on SQLite, or on a database not known yet,
    // gets the hooks that group its rows by their columns, see
    // `groupSqliteColumns()`. On the prototype, they sent every insert through
    // the slower path of queries with `onAfterBuild` hooks: 20% more
    // instructions for an insert of one row on postgres.
    if (this.models.length > 1) {
      const knex = builder.$$fields.knex();

      if (knex === null || isSqlite(knex)) {
        this.onAfterBuild = this.groupSqliteColumns;
        this.queryBatches = this.insertColumnGroupBatches;
        this.hooksPerInstance();
      }
    } else if (this.models.length === 0) {
      // Like `insertGraph([])`. knex has no SQL for it: "The query is empty".
      builder.resolve([]);
    }

    return true;
  }

  // Returns synchronously when no hook returns a promise and no query is
  // needed, so that the query doesn't wait for promises it doesn't need.
  onBefore2(builder: QueryBuilder, result: unknown): unknown {
    renewModels(this, builder);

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

    if (isMySql(builder.knex()) && this.needsMySqlIds(builder)) {
      return after(
        after(maybePromise, () => this.prepareMySqlInsertIds(builder)),
        () => result,
      );
    }

    return after(maybePromise, () => result);
  }

  // Whether MySQL's insert id may not be enough: for more rows, a composite id, or an
  // id that isn't given, or is 0, and may not be `AUTO_INCREMENT`.
  needsMySqlIds(builder: QueryBuilder): boolean {
    const { models } = this;
    const idColumn = builder.$$fields.modelClass.getIdColumn();

    return (
      models.length > 1 ||
      Array.isArray(idColumn) ||
      (models.length === 1 && idColumn !== null && (!models[0].$hasId() || isZeroId(models[0])))
    );
  }

  hasBeforeInsertHooks(builder: QueryBuilder): boolean {
    const model = this.models[0];

    return (
      (this.callInstanceBeforeInsert &&
        !!model &&
        model.$beforeInsert !== getModel().prototype.$beforeInsert) ||
      hasStaticHook(builder.$$fields.modelClass, 'beforeInsert')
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
    this.takesInsertId = true;
    this.zeroIdModels = null;

    if (!Array.isArray(builder.$$fields.modelClass.getIdColumn())) {
      return after(this.prepareMySqlDefaultId(builder), () =>
        this.models.length > 1 && !this.returnsRows
          ? this.prepareMySqlBatchInsert(builder)
          : undefined,
      );
    }

    return after(this.prepareMySqlCompositeInsertId(builder), () => {
      // The insert id isn't the missing part of the id: with `onConflict()`,
      // or it's no `AUTO_INCREMENT` column, or the models miss different parts,
      // or the table numbers the rows of a multi-row insert in several sequences.
      const missesIds =
        this.insertIdProperty === null && !this.models.every((model) => model.$hasId());

      return after(missesIds && canReturnIds(builder), (returnsRows) => {
        if (returnsRows) {
          this.returnsRows = true;
          return;
        }

        return after(missesIds ? this.setUuids(builder) : undefined, () =>
          this.models.length > 1 ? this.prepareMySqlBatchInsert(builder) : undefined,
        );
      });
    });
  }

  // An id that isn't `AUTO_INCREMENT` can have a default, like `(uuid())`. MySQL doesn't
  // tell which one a row got: its insert id is 0. As the id, that would relate the
  // rows of a graph to no row, and MySQL finds any text that starts with a letter
  // with `id = 0`. MariaDB can return the id to a user who may read it, and otherwise the
  // row gets its UUID before the insert, see `setUuids()`. Another id isn't known
  // after the insert.
  // With `onConflict()`, only MariaDB can return it: with a UUID from before the insert,
  // `merge()` would give the existing row a new id.
  // Reads the column of each table once per knex instance, and returns synchronously
  // after that for an `AUTO_INCREMENT` id.
  prepareMySqlDefaultId(builder: QueryBuilder): void | PromiseLike<void> {
    const idColumn = builder.$$fields.modelClass.getIdColumn() as string | null;
    const haveIds = this.models.every((model) => model.$hasId());

    if (
      idColumn === null ||
      (haveIds && !this.models.some(isZeroId)) ||
      (builder.has(/onConflict/) && !canReturnRows(builder))
    ) {
      return;
    }

    return after(readMySqlColumn(builder, idColumn), ({ isAutoIncrement, isReadable }) => {
      if (isAutoIncrement !== false) {
        return;
      }

      this.takesInsertId = false;

      if (haveIds) {
        return;
      }

      if (isReadable && canReturnRows(builder)) {
        this.returnsRows = true;
        return;
      }

      return this.setUuids(builder);
    });
  }

  // Gives the models the UUIDs that their rows would get: from SQL like `raw('uuid()')`,
  // or from the defaults of the id columns that they have no value for.
  setUuids(builder: QueryBuilder): void | Promise<void> {
    if (this.models.every((model) => model.$hasId()) || builder.has(/onConflict/)) {
      return;
    }

    return this.readUuids(builder);
  }

  async readUuids(builder: QueryBuilder): Promise<void> {
    const modelClass = builder.$$fields.modelClass;
    const props = modelClass.getIdPropertyArray();

    for (const [i, column] of modelClass.getIdColumnArray().entries()) {
      const { uuidDefault } = await readMySqlColumn(builder, column);
      const uuids: { model: Model; sql: string }[] = [];

      for (const model of this.models) {
        if (model[props[i]] !== undefined && model[props[i]] !== null) {
          continue;
        }

        const given = getQueryProps(model)?.[props[i]];
        const sql = given === undefined ? uuidDefault : uuidSqlOf(given, builder);

        if (sql !== null) {
          uuids.push({ model, sql });
        }
      }

      for (const batch of chunk(uuids, UUIDS_PER_QUERY)) {
        const selects = batch.map(({ sql }, j) => `${sql} as id${j}`);
        const [[row]] = await builder.knex().raw(`select ${selects.join(', ')}`);

        Object.values(row).forEach((uuid, j) => {
          batch[j].model.$setDatabaseJson({ [column]: uuid });
          removeOverriddenQueryProps(batch[j].model);
        });
      }
    }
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
  prepareMySqlBatchInsert(builder: QueryBuilder): void | PromiseLike<void> {
    if (this.insertIdProperty !== null) {
      // MySQL gives every model that part of its composite id.
      return this.prepareBatchIds(builder, 0, 0, 0);
    }

    let withId = 0;
    let withSqlId = 0;
    let withZeroId = 0;

    for (const model of this.models) {
      if (isZeroId(model)) {
        ++withZeroId;
      } else if (model.$hasId()) {
        ++withId;
      } else if (hasSqlId(model)) {
        ++withSqlId;
      }
    }

    if (withZeroId === 0) {
      return this.prepareBatchIds(builder, withId, withSqlId, 0);
    }

    const idProps = builder.$$fields.modelClass.getIdPropertyArray();

    return after(findAutoIncrementProperty(builder, idProps), (autoIncrement) =>
      autoIncrement === null
        ? this.prepareBatchIds(builder, withId + withZeroId, withSqlId, 0)
        : this.prepareBatchIds(builder, withId, withSqlId, withZeroId),
    );
  }

  // `withId` and `withSqlId` are the numbers of models with an id and with SQL as their id,
  // and `withZeroId` of the ones that get their id from MySQL although they have one, see
  // `isZero()`.
  prepareBatchIds(
    builder: QueryBuilder,
    withId: number,
    withSqlId: number,
    withZeroId: number,
  ): void | PromiseLike<void> {
    if (withId === this.models.length) {
      return;
    }

    const knex = builder.knex();
    const increment = autoIncrementIncrements.get(knex.client.config);

    // The ids can't be computed when only some rows have one, or when the app gave them as
    // SQL. `onConflict()` may skip or update rows, and the increment of a Galera cluster
    // can change.
    const needsRows = withId + withSqlId > 0 || builder.has(/onConflict/) || increment === CHANGES;

    return after(needsRows && canReturnIds(builder), (returnsRows) => {
      if (returnsRows) {
        this.returnsRows = true;
        return;
      }

      if (withId > 0 && withId + withSqlId + withZeroId < this.models.length) {
        throw new Error(
          `batch insert on MySQL can't return ids when only some rows have an id. Set the id on all rows or none.`,
        );
      }

      if (withId + withSqlId > 0 || (withZeroId > 0 && builder.has(/onConflict/))) {
        this.takesInsertId = false;
        this.zeroIdModels = withZeroId > 0 ? this.models.filter(isZeroId) : null;
        return;
      }

      if (
        Array.isArray(builder.$$fields.modelClass.getIdColumn()) &&
        this.insertIdProperty === null
      ) {
        return;
      }

      return this.prepareIncrement(builder, increment);
    });
  }

  // Finds the difference between the ids of the rows of a batch.
  prepareIncrement(builder: QueryBuilder, increment: number | undefined): void | Promise<void> {
    const knex = builder.knex();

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

    builder.$$fields.onConnection = async (connection) => {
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
  // overwrite other ids, like a `uuid()` default. And only for a single model:
  // the ids of a multi-row merge can't be told apart. MariaDB can return both.
  //
  // A model with an id needs it too when its row can conflict with an existing
  // one by another key, and `updatesId` is false: the row keeps its own id.
  // Reads the columns of each table once per knex instance, and returns
  // synchronously after that. Called by `MergeOperation.onBefore2()`, after the
  // `$beforeInsert()` hooks, so that only upserts pay for it.
  prepareMySqlMerge(builder: QueryBuilder, updatesId: boolean): void | PromiseLike<void> {
    const idColumn = builder.$$fields.modelClass.getIdColumn();
    this.mergeIdColumn = null;

    if (typeof idColumn !== 'string') {
      return;
    }

    // `prepareMySqlInsertIds()` has set it for more models.
    if (this.models.length === 1) {
      this.returnsRows = false;
    }

    if (this.models.some((model) => model.$hasId())) {
      if (updatesId || getConflictColumns(builder).includes(idColumn)) {
        return;
      }

      if (canReturnRows(builder)) {
        this.returnsRows = true;
        return;
      }
    }

    if (this.models.length !== 1) {
      return;
    }

    return after(readMySqlColumn(builder, idColumn), ({ isAutoIncrement, isReadable }) => {
      this.mergeIdColumn = isAutoIncrement ? idColumn : null;
      this.takesInsertId = isAutoIncrement !== false;
      this.returnsRows = !this.takesInsertId && isReadable && canReturnRows(builder);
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

    return knexBuilder.insert(valuesOf(this.rowsToInsert(builder), builder));
  }

  // The rows of the statement that is being built.
  rowsToInsert(builder: QueryBuilder): Record<string, unknown>[] {
    return (
      this.columnGroup?.rows ??
      this.databaseRows ??
      this.models.map((model) => model.$toDatabaseJson(builder))
    );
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
      // SQLite inserts one row without columns at a time, with `default values`.
      const group = columns === '' ? undefined : groups.get(columns);

      if (group === undefined) {
        groups.set(columns || `\u0001${groups.size}`, { models: [model], rows: [row] });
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
      return readDatabaseRows(builder.$$fields.knex(), mergeWhileReading, this, { builder, ret });
    }

    const isOnConflict = builder.has('onConflict');

    if (isObject(ret[0])) {
      if (isOnConflict && ret.length !== this.models.length) {
        // With `onConflict()`, ignored rows (and rows not updated because of a
        // `where` clause after `merge()`) are not returned, so the returned rows
        // can't be merged to the models based on their position.
        return mergeMatchingRows(builder, this.models, ret as Record<string, unknown>[]);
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
      this.setInsertIds(builder, ret as InsertedId[]);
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
  setInsertIds(builder: QueryBuilder, ret: InsertedId[]): void {
    if (builder.$$fields.modelClass.getIdColumn() === null) {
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
      const id = model.$id();

      // Don't set the id if the model already has one. MySQL and Sqlite don't return the correct
      // primary key value if the id is not generated in db, but given explicitly. MySQL
      // returns `0` when it generated none, also for rows that `onConflict()` ignored.
      // It generates one for the id `0`, see `isZero()`.
      if (!id || (id === '0' && isMySql(builder.knex()))) {
        if (ret[i] && this.takesInsertId) {
          model.$id(ret[i]);
        }
      } else if (this.mergeIdColumn !== null && isOtherId(ret[i], id)) {
        // The row that the model conflicted with, see `prepareMySqlMerge()`.
        model.$id(ret[i]);
      }
    }
  }

  setMySqlBatchInsertIds(builder: QueryBuilder, firstId: InsertedId): void {
    if (this.zeroIdModels !== null) {
      this.setZeroIds(builder, this.zeroIdModels, firstId);
      return;
    }

    const increment = this.autoIncrementIncrement;

    // `onConflict()` may skip or update rows, which breaks the id sequence.
    if (increment === null || builder.has(/onConflict/) || !firstId || !this.takesInsertId) {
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

  // The ids of the models with 0 in a batch in which others have ids of the app. MySQL
  // returns the first id that it gave to a row, or the last one of the app when it gave none,
  // as with `NO_AUTO_VALUE_ON_ZERO`. That's enough for one such model. The ids of more depend
  // on the ids of the app, and on the inserts of others, so those models get none, and neither
  // does one that `onConflict()` may skip or update. As 0, it would relate rows to no row.
  setZeroIds(builder: QueryBuilder, models: Model[], insertId: InsertedId): void {
    const [idProp] = builder.$$fields.modelClass.getIdPropertyArray();
    const isOfApp = this.models.some((model) => String(model.$id()) === String(insertId));

    if (models.length > 1 || this.models.some(hasSqlId) || builder.has(/onConflict/)) {
      for (const model of models) {
        model[idProp] = undefined;
      }
    } else if (!isOfApp) {
      models[0].$id(insertId);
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
    clone.input = this.input;
    clone.isArray = this.isArray;
    clone.autoIncrementIncrement = this.autoIncrementIncrement;
    clone.callInstanceBeforeInsert = this.callInstanceBeforeInsert;
    clone.mergeIdColumn = this.mergeIdColumn;
    clone.insertIdProperty = this.insertIdProperty;
    clone.takesInsertId = this.takesInsertId;
    clone.zeroIdModels = this.zeroIdModels;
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

// The id property that MySQL's insert id belongs to, for models with a composite id: the
// `AUTO_INCREMENT` one, when none of the models has a value for it, or only 0 (see
// `isZero()`), and all of them have the others. `null` otherwise, and when the ids of
// several rows can't be computed from the first one (see `isMySqlInnoDb()`). Graph inserts
// ask this before they put rows without ids in one insert, see `GraphInsertAction`.
// Returns synchronously after the first lookup of a table.
function findMySqlInsertIdProperty(
  builder: QueryBuilder,
  models: Model[],
): string | null | PromiseLike<string | null> {
  if (models.length === 0) {
    return null;
  }

  const props = builder.$$fields.modelClass.getIdPropertyArray();
  const isGenerated = (value: unknown): boolean =>
    value === undefined || value === null || isZero(value);
  const candidates = props.filter((prop) => isGenerated(models[0][prop]));

  return after(findAutoIncrementProperty(builder, candidates), (autoIncrement) => {
    const isInsertId =
      autoIncrement !== null &&
      models.every((model) =>
        props.every((prop) =>
          prop === autoIncrement
            ? isGenerated(model[prop])
            : model[prop] !== undefined && model[prop] !== null,
        ),
      );

    if (!isInsertId || models.length === 1) {
      return isInsertId ? autoIncrement : null;
    }

    return after(isMySqlInnoDb(builder), (isInnoDb) => (isInnoDb ? autoIncrement : null));
  });
}

// The one of the id properties `props` whose column is `AUTO_INCREMENT`, or `null`. A table
// has one such column at most. MySQL doesn't tell for the columns of a view, see
// `toMySqlColumn()`: an id of one column counts then. Reads each column once per knex
// instance, and returns synchronously after that.
function findAutoIncrementProperty(
  builder: QueryBuilder,
  props: string[],
): string | null | PromiseLike<string | null> {
  const modelClass = builder.$$fields.modelClass;
  const idProps = modelClass.getIdPropertyArray();
  const idColumns = modelClass.getIdColumnArray();

  return props.reduce<string | null | PromiseLike<string | null>>(
    (found, prop) =>
      after(
        found,
        (found) =>
          found ??
          after(
            readMySqlColumn(builder, idColumns[idProps.indexOf(prop)]),
            ({ isAutoIncrement }) => ((isAutoIncrement ?? idProps.length === 1) ? prop : null),
          ),
      ),
    null,
  );
}

// What the builder's table gives the column `name` on MySQL. Reads the columns of each
// table once per knex instance, and returns synchronously after that.
function readMySqlColumn(builder: QueryBuilder, name: string): MySqlColumn | Promise<MySqlColumn> {
  const knex = builder.knex();
  // The table in the schema of `withSchema()`, as `columnInfo()` reads it.
  const schema = (builder.$$fields.context.options as { schema?: string }).schema;
  const table = schema ? `${schema}.${builder.tableName()}` : builder.tableName();
  const key = `${table}\n${name}`;
  let columns = mySqlColumns.get(knex.client.config);

  if (columns === undefined) {
    columns = new Map();
    mySqlColumns.set(knex.client.config, columns);
  }

  const column = columns.get(key);

  if (column !== undefined) {
    return column;
  }

  return knex
    .raw('show full columns from ?? where `Field` = ?', [table, nameInDatabase(builder, name)])
    .then(([rows]: any) => {
      const column = rows.length === 1 ? toMySqlColumn(rows[0]) : UNKNOWN_COLUMN;
      columns.set(key, column);
      return column;
    });
}

// Whether an id is 0, like the one of a new row from a form. MySQL gives a row with 0 in its
// `AUTO_INCREMENT` column the next id, unless the sql_mode has `NO_AUTO_VALUE_ON_ZERO`, in
// which only one row of a table can have it.
function isZero(id: unknown): boolean {
  return id === 0 || id === '0' || (typeof id === 'bigint' && Number(id) === 0);
}

// Whether the id of a model is one column, and 0.
function isZeroId(model: Model): boolean {
  return isZero(model.$id());
}

// Whether the app gave an id of the model as SQL, like `raw('uuid()')`, whose value only the
// database knows.
function hasSqlId(model: Model): boolean {
  const queryProps = getQueryProps(model);

  return (
    queryProps !== undefined &&
    (model.constructor as ModelClass)
      .getIdPropertyArray()
      .some((prop) => queryProps[prop] !== undefined)
  );
}

// The SQL of a value that the app gave, when that's a new UUID, like `raw('uuid()')` and
// `fn.uuid()`.
function uuidSqlOf(value: unknown, builder: QueryBuilder): string | null {
  const convertable = value as { toKnexRaw(builder: QueryBuilder): unknown };
  const raw = isFunction(convertable.toKnexRaw) ? convertable.toKnexRaw(builder) : value;
  const sql = isKnexRaw(raw) ? String(raw) : '';

  return UUID_SQL.test(sql) ? sql : null;
}

// Whether an insert can return its rows on MariaDB. With a condition for `merge()`, MariaDB
// would also return the rows that it leaves alone, which can be those of another tenant.
function canReturnRows(builder: QueryBuilder): boolean {
  return mariaDbReturnsInsertedRows(builder.knex()) && !hasMergeCondition(builder);
}

// Whether an insert can return the ids of its rows: on MariaDB, for a user who may read
// them, see `mariaDbReturnsInsertedRows()`. Reads the id columns of each table once per
// knex instance, and returns synchronously after that.
function canReturnIds(builder: QueryBuilder): boolean | PromiseLike<boolean> {
  if (!canReturnRows(builder)) {
    return false;
  }

  return builder.$$fields.modelClass
    .getIdColumnArray()
    .reduce<boolean | PromiseLike<boolean>>(
      (canReturn, column) =>
        after(
          canReturn,
          (canReturn) =>
            canReturn && after(readMySqlColumn(builder, column), ({ isReadable }) => isReadable),
        ),
      true,
    );
}

// A row of `show full columns`: Field, Type, Collation, Null, Key, Default, Extra and
// Privileges, the rights of the user. Not by the names, which the `postProcessResponse`
// of the knex config can change.
//
// The `AUTO_INCREMENT` column of a table is a column without a key and with the default 0
// in a view of the table. An insert through the view returns its value all the same.
function toMySqlColumn(row: object): MySqlColumn {
  const [, , , , key, value, extra, privileges] = Object.values(row);
  const isAutoIncrement = /auto_increment/i.test(String(extra));
  const canBeOfView = !key && String(value) === '0';

  return {
    isAutoIncrement: isAutoIncrement || (canBeOfView ? null : false),
    uuidDefault: UUID_SQL.test(String(value)) ? String(value) : null,
    isReadable: /select/i.test(String(privileges)),
  };
}

// The name of a table or a column in the database, after the identifier mapping
// of the knex config, like `knexSnakeCaseMappers()`. `??` applies it too, and a
// name that is a value of the SQL needs this.
function nameInDatabase(builder: QueryBuilder, name: string): string {
  const { wrapIdentifier } = builder.knex().client.config;
  return typeof wrapIdentifier === 'function' ? wrapIdentifier(name, (it: string) => it) : name;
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
  const schema = (builder.$$fields.context.options as { schema?: string }).schema;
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

  const name = nameInDatabase(builder, tableName);
  const query = schema
    ? knex.raw('show table status from ?? where `Name` = ?', [schema, name])
    : knex.raw('show table status where `Name` = ?', [name]);

  return query.then(([rows]: any) => {
    // Name, Engine, Version, ... Not by the names, as in `toMySqlColumn()`.
    const isInnoDb = rows.length === 1 && /^innodb$/i.test(String(Object.values(rows[0])[1]));
    tables.set(key, isInnoDb);
    return isInnoDb;
  });
}

// Whether MySQL reported another id than the one a model was inserted with. The
// drivers round an id from 2^53 on, unless they are configured to return a
// string or a BigInt, so such a number doesn't tell.
function isOtherId(insertId: InsertedId, id: unknown): boolean {
  return (
    !!insertId &&
    (typeof insertId !== 'number' || Number.isSafeInteger(insertId)) &&
    String(insertId) !== String(id)
  );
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
// id column, or with ids that the app gave as SQL, which can be in any order, the rows
// are merged by position: a server does return the rows of `values` in their order.
function mergeRowsById(
  builder: QueryBuilder,
  models: Model[],
  rows: Record<string, unknown>[],
): void {
  const idColumnOrColumns = builder.$$fields.modelClass.getIdColumn();
  const idColumn = typeof idColumnOrColumns === 'string' ? idColumnOrColumns : null;
  const isNumericId = (row: Record<string, unknown>): boolean =>
    typeof row[idColumn!] === 'number' || typeof row[idColumn!] === 'bigint';

  if (
    idColumn === null ||
    rows.length !== models.length ||
    models.some(hasSqlId) ||
    !rows.every(isNumericId)
  ) {
    for (let i = 0, l = models.length; i < l; ++i) {
      models[i].$setDatabaseJson(rows[i]);
    }

    return;
  }

  const modelsById = new Map<string, Model>();
  const modelsWithoutId: Model[] = [];
  const hasZeroRow = rows.some((row) => Number(row[idColumn]) === 0);

  for (const model of models) {
    if (model.$hasId() && (hasZeroRow || !isZeroId(model))) {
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
    return builder.$$fields.modelClass.getIdColumn() as string | string[];
  }

  const idColumns = builder.$$fields.modelClass.getIdColumnArray();
  const columns = Array.from(new Set(idColumns.concat(conflictColumns)));

  return columns.length === 1 ? columns[0] : columns;
}

function callBeforeInsert(builder: QueryBuilder, models: Model[]): unknown {
  const maybePromise = callInstanceBeforeInsert(builder, models);
  return after(maybePromise, () => callStaticBeforeHook(builder, 'beforeInsert'));
}

function callInstanceBeforeInsert(builder: QueryBuilder, models: Model[]): unknown {
  return mapAfterAllReturn(
    models,
    (model: Model) => model.$beforeInsert(contextOf(builder)),
    models,
  );
}

function callAfterInsert(builder: QueryBuilder, models: Model[], result: unknown): unknown {
  const maybePromise = callInstanceAfterInsert(builder, models);
  return after(maybePromise, () => callStaticAfterHook(builder, 'afterInsert', result));
}

function callInstanceAfterInsert(builder: QueryBuilder, models: Model[]): unknown {
  return mapAfterAllReturn(
    models,
    (model: Model) => model.$afterInsert(contextOf(builder)),
    models,
  );
}

// What knex inserts. It has no SQL for several rows without any column, like
// `insert([{}, {}])`: "The query is empty".
function valuesOf(rows: object[], builder: QueryBuilder): unknown {
  if (rows.length < 2 || !rows.every(isEmpty)) {
    return rows;
  }

  const knex = builder.knex();

  if (isMySql(knex)) {
    return knex.raw(`() values ${rows.map(() => '()').join(', ')}`);
  }

  // Elsewhere an insert of several rows needs a column.
  const [idColumn] = asArray(builder.$$fields.modelClass.getIdColumn());
  return idColumn ? rows.map(() => ({ [idColumn]: knex.raw('default') })) : rows;
}

export {
  InsertOperation,
  canReturnIds,
  findMySqlInsertIdProperty,
  hasSqlId,
  findAutoIncrementProperty,
  isZero,
};
