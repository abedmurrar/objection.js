import { withWhereScope } from '../whereScopes';
import { isMariaDb, isMySql, isSqlite } from '../../utils/knexUtils';
import type { QueryBuilder } from './types';
import type { QueryBuilderOperation as Operation } from './QueryBuilderOperation';
import { DelegateOperation } from './DelegateOperation';
import { UpdateOperation } from './UpdateOperation';
import {
  conditionsReadTable,
  hasJoinsToTable,
  isMariaDbBefore,
  isMariaDbDeleteOfTables,
  isMariaDbDeleteWithAlias,
  rejectsSameTableSubqueries,
  valueReadsTable,
} from '../transformations/toKnexSubquery';

interface BuilderClass {
  JoinSelector: RegExp;
  WhereSelector: RegExp;
}

interface WriteSummary {
  hasJoinOperation: boolean;
  hasRangeOperation: boolean;
}

const OrderSelector = /^orderBy/;
const OrderAndRangeSelector = /^(orderBy\w*|limit|offset)$/;
const RangeSelector = /^(limit|offset)$/;
const ExistsSelector = /exists$/i;

// knex leaves the joins out of updates on every database but MySQL, so an
// update with joins changed every row that its where clauses matched without
// the joined tables, or all the rows when it had none. Deletes with joins don't
// compile on SQLite. Such a write filters its rows by their ids in a subquery
// that has the joins and the where clauses instead.
//
// With `withRange`, the subquery has the order, the limit and the offset of
// the write too: knex leaves them out of updates and deletes where the
// database has no such clauses, so the write changed every matching row.
function filterJoinedWriteByIds(builder: QueryBuilder, withRange = false): void {
  const builderClass = builder.constructor as unknown as BuilderClass;

  if (!withRange && !builder.has(builderClass.JoinSelector)) {
    return;
  }

  const modelClass = builder.$$fields.modelClass;

  if (modelClass.getIdColumn() === null) {
    throw new Error(
      withRange
        ? `${modelClass.name} has no idColumn, which an update or a delete with limit() or offset() needs on this database: the rows are filtered by their ids in a subquery that has the limit.`
        : `${modelClass.name} has no idColumn, which an update or a delete with joins needs on this database: the rows are filtered by their ids in a subquery that has the joins.`,
    );
  }

  const idProp = modelClass.getIdRelationProperty();
  const subquery = moveRangeToRowsQuery(builder, withRange);
  subquery.select(idProp.refs(subquery));

  // MySQL and MariaDB compile the joins of updates and deletes, but have no
  // limit in them: such a write keeps its joins and where clauses, and the
  // subquery only picks the rows of the limit. Its values read the joined
  // tables as they do without a limit.
  const hasJoins = builder.has(builderClass.JoinSelector);
  const keepsJoins = hasJoins && isMySql(builder.$$fields.knex()) && !isAliasedDelete(builder);

  // Elsewhere the values of an update read the joined row from a query of
  // their own, when there are joins: a write with only a limit has none.
  if (!keepsJoins && hasJoins && builder.isUpdate()) {
    setJoinedValueQuery(builder, idProp);
  }

  if (!keepsJoins) {
    clearFilters(builder);
  }

  withWhereScope(builder, () => builder.whereInComposite(idProp.refs(builder), subquery));
}

// A find of the rows that the write changes. With `withRange`, the order, the
// limit and the offset of the write move there.
function moveRangeToRowsQuery(builder: QueryBuilder, withRange: boolean): QueryBuilder {
  const { WhereSelector } = builder.constructor as unknown as BuilderClass;
  // The hooks of the context run for this query again. It gets the conditions
  // that they added here all the same, as it's a find: a hook that only adds them
  // to writes doesn't add them there.
  const rowsQuery = builder
    .modelClass()
    .query()
    .childQueryOf(builder)
    .copySettingsOf(builder)
    .copyFrom(builder, WhereSelector);
  copyJoins(rowsQuery, builder);

  if (withRange) {
    // With joins, the limit counts the joined rows, like that of a select with
    // the same joins.
    rowsQuery.copyFrom(builder, OrderAndRangeSelector);
    builder.clear(OrderAndRangeSelector);
  }

  // Two writes of the same rows would both get a shared lock of them here, and wait for
  // each other to change them: a deadlock.
  if (isMySql(builder.$$fields.knex())) {
    rowsQuery.forUpdate(rowsQuery.tableRef());
  }

  return rowsQuery;
}

function clearFilters(builder: QueryBuilder): void {
  const { JoinSelector, WhereSelector } = builder.constructor as unknown as BuilderClass;
  builder.clear(WhereSelector);
  builder.clear(JoinSelector);
}

// Picks the rows of a write before it changes any, if a subquery in its
// conditions or its values reads the table of the write, and returns whether it
// does. MySQL only takes such a subquery in a derived table, and reads one that
// uses the columns of the written row again for each row, when the rows before
// it have changed already. This deletes a person without children, then the
// parent whose only child that was, and so on:
//
//   delete from persons where not exists (
//     select * from (select 1 from persons as c where c.parentId = persons.id) as x
//   )
//
// A write with joins does the same when MySQL reads its table before the others.
//
// MariaDB takes the subquery as it is and reads the rows first, but from 11.4 on
// not for the values of an update with an order and a limit. SQLite does for the
// conditions, but not for the values, also when they are of a joined row.
function pickRowsOfOwnTable(builder: QueryBuilder, summary: WriteSummary): boolean {
  const knex = builder.$$fields.knex();
  const isMySqlServer = rejectsSameTableSubqueries(knex) || isMariaDbDeleteOfTables(builder);

  if (!isMySqlServer && !isSqlite(knex) && !builder.has(OrderAndRangeSelector)) {
    return false;
  }

  const modelClass = builder.$$fields.modelClass;
  const tableName = builder.tableName();
  const update = findUpdate(builder);
  const values = update === null ? [] : update.sqlValues();
  const valuesReadTable = valueReadsTable(values, tableName);

  const hasJoinedValues = summary.hasJoinOperation && values.length !== 0;
  // SQLite reads the values of a joined row in a query of their own, which has
  // the joins and the conditions of the write.
  const readsJoinedRowAgain = isSqlite(knex) && hasJoinedValues;

  const readsTable =
    valuesReadTable ||
    (readsJoinedRowAgain && hasJoinsToTable(builder, tableName)) ||
    ((isMySqlServer || readsJoinedRowAgain) &&
      conditionsReadTable(builder, tableName) &&
      !builder.has((op: Operation) => op.hasConditionsInSubquery));

  // Without an id, the rows can't be picked.
  if (!readsTable || modelClass.getIdColumn() === null) {
    return false;
  }

  const rowsQuery = moveRangeToRowsQuery(builder, summary.hasRangeOperation);
  clearFilters(builder);

  if (update !== null && (valuesReadTable || hasJoinedValues)) {
    // The values are picked with the rows, which the update joins. MySQL has no
    // order in an update with joins.
    update.pickedRowsQuery = rowsQuery;
    builder.clear(OrderSelector);
  } else {
    const idProp = modelClass.getIdRelationProperty();
    rowsQuery.select(idProp.refs(rowsQuery));
    withWhereScope(builder, () => builder.whereInComposite(idProp.refs(builder), rowsQuery));
  }

  return true;
}

// The update of `builder`, also the one inside a `patchAndFetch()`.
function findUpdate(builder: QueryBuilder): UpdateOperation | null {
  const op: Operation | null = builder.findOperation(UpdateOperation);
  return op instanceof DelegateOperation
    ? (op.delegate as UpdateOperation)
    : (op as UpdateOperation | null);
}

// Whether an `onBuild` hook of the context of `builder`, like the one of
// `filters()`, added the operation, also inside another one, like the joins of
// `joinRelated()`.
function isFromContext(builder: QueryBuilder, op: Operation): boolean {
  const contextOperations = builder.$$fields.contextOperations;
  return (
    contextOperations !== null &&
    (contextOperations.has(op) || op.isAncestorInSet(contextOperations))
  );
}

// Selects the operations of `builder` to copy to a subquery that is built with
// its context, like a child query: the hooks of the context run for it again.
function notFromContext(builder: QueryBuilder, selector: RegExp) {
  return builder.$$fields.contextOperations === null
    ? selector
    : (op: Operation) => selector.test(op.name as string) && !isFromContext(builder, op);
}

// Copies the joins to a subquery that is built with the context of `builder`.
// Its hooks run for the subquery again, and a table can't be joined twice. But
// the subquery is a find: a hook that only adds its joins to writes doesn't add
// them there, and they're copied then.
function copyJoins(subquery: QueryBuilder, builder: QueryBuilder): void {
  const { JoinSelector } = builder.constructor as unknown as BuilderClass;
  subquery.copyFrom(builder, notFromContext(builder, JoinSelector));

  const isContextJoin = (op: Operation) =>
    JoinSelector.test(op.name as string) && isFromContext(builder, op);

  if (builder.$$fields.contextOperations === null || !builder.has(isContextJoin)) {
    return;
  }

  // The write removes its own ones after this.
  const contextJoins = builder.$$fields.modelClass.query().copyFrom(builder, isContextJoin);

  subquery.onBuild((subquery: QueryBuilder) => {
    const added = subquery.$$fields.contextOperations;

    // `joinRelated()` has its joins later.
    if (added === null || ![...added].some((op) => /join/i.test(op.name as string))) {
      subquery.copyFrom(contextJoins, JoinSelector);
    }
  });
}

// The values of an update can read the joined tables, like
// `patch({ mentorId: ref('actedIn.directorId') })`. They're read from a query
// of the same row with the joins: the table is aliased there, and the row is
// the one whose id is the id of the updated row.
function setJoinedValueQuery(
  builder: QueryBuilder,
  idProp: ReturnType<ReturnType<QueryBuilder['modelClass']>['getIdRelationProperty']>,
): void {
  const builderClass = builder.constructor as unknown as BuilderClass;
  const modelClass = builder.$$fields.modelClass;
  // Forked, so that the alias doesn't become the alias of the update too.
  const valueQuery = modelClass
    .query()
    .childQueryOf(builder, { fork: true })
    .copySettingsOf(builder)
    .alias(JOINED_ROW_ALIAS)
    .copyFrom(builder, builderClass.WhereSelector);
  copyJoins(valueQuery, builder);

  valueQuery.whereComposite(idProp.refs(valueQuery), idProp.refs(builder));

  const update = findUpdate(builder);

  if (update !== null) {
    update.joinedValueQuery = valueQuery;
  }
}

const JOINED_ROW_ALIAS = 'objection_joined_row';

// knex writes the alias of a delete with joins where MySQL takes none:
// `delete persons as p from persons as p inner join ...`.
function isAliasedDelete(builder: QueryBuilder): boolean {
  return builder.isDelete() && builder.alias() !== null;
}

function hasLateralJoin(builder: QueryBuilder, knex: unknown): boolean {
  return !isMySql(knex) && builder.has(/joinLateral$/i);
}

// Runs after the `onBuild()` hooks of a write. Those of the many-to-many writes
// have moved their conditions, joins, order and limit to a subquery already.
function filterJoinedWrite(builder: QueryBuilder): void {
  const knex = builder.$$fields.knex();
  const summary = builder.$$fields.summary() as WriteSummary;
  const isUpdate = builder.isUpdate();

  if (!isUpdate && !builder.isDelete()) {
    return;
  }

  // Postgres always reads the rows before it changes any.
  if ((isMySql(knex) || isSqlite(knex)) && pickRowsOfOwnTable(builder, summary)) {
    return;
  }

  if (!summary.hasJoinOperation && !summary.hasRangeOperation) {
    return;
  }

  if (summary.hasRangeOperation && rangeNeedsIds(builder, isUpdate, isMySql(knex))) {
    filterJoinedWriteByIds(builder, true);
  } else if (
    isUpdate
      ? !isMySql(knex)
      : isSqlite(knex) ||
        hasLateralJoin(builder, knex) ||
        (isMySql(knex) && isAliasedDelete(builder))
  ) {
    // knex only compiles the joins of updates on MySQL, and those of deletes on
    // every database but SQLite, on MySQL without an alias. On Postgres it
    // writes them as `using`, which takes no raw SQL like that of a lateral join.
    filterJoinedWriteByIds(builder);
  }
}

// knex compiles the limit of updates and deletes only on MySQL, and their
// offset nowhere. On MySQL it leaves the order out of deletes, and MySQL has no
// limit in an update or a delete with joins.
function rangeNeedsIds(builder: QueryBuilder, isUpdate: boolean, isMySqlKnex: boolean): boolean {
  if (hasNonZeroOffset(builder)) {
    return true;
  }

  if (!builder.has('limit')) {
    // `page(0, n)` only adds `offset(0)` to a query without a limit.
    return false;
  }

  if (!isMySqlKnex) {
    return true;
  }

  const builderClass = builder.constructor as unknown as BuilderClass;

  return (
    builder.has(builderClass.JoinSelector) ||
    (!isUpdate && builder.has(OrderSelector)) ||
    isMariaDbDeleteWithAlias(builder) ||
    runsSubqueryPerRow(builder)
  );
}

// Whether the database runs the subqueries of a write with a limit for each row, and
// reads and locks the table until it has enough rows. A select with the same conditions
// and the limit starts with the subquery, and finds the rows by an index.
//
// MariaDB from 11.1 on plans the write like that itself, but not one with an `exists` or
// an update with an order. Older versions only read the picked rows by their ids in a
// write of several tables, see `writeAsJoin()`, which isn't for updates with SQL values.
//
// An update with `returning()` on MariaDB reads the whole table when its limit is in a
// subquery, see `ReturningOperation`.
function runsSubqueryPerRow(builder: QueryBuilder): boolean {
  if (
    builder.$$fields.modelClass.getIdColumn() === null ||
    builder.has('returning') ||
    !conditionsReadTable(builder, null)
  ) {
    return false;
  }

  const knex = builder.$$fields.knex();

  if (!isMariaDb(knex)) {
    return true;
  }

  return isMariaDbBefore(knex, 11, 1)
    ? findUpdate(builder)?.hasSqlValues() !== true
    : builder.has(OrderSelector) || builder.has(ExistsSelector);
}

function hasNonZeroOffset(builder: QueryBuilder): boolean {
  let found = false;

  builder.forEachOperation('offset', (op) => {
    const args = (op as unknown as { args: unknown[] | null }).args;

    if (args && args.length > 0 && Number(args[0]) !== 0) {
      found = true;
    }
  });

  return found;
}

export {
  findUpdate,
  filterJoinedWrite,
  filterJoinedWriteByIds,
  notFromContext,
  OrderAndRangeSelector,
  RangeSelector,
};
