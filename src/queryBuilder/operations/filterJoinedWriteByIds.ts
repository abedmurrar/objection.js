import { withWhereScope } from '../whereScopes';
import { isMySql, isSqlite } from '../../utils/knexUtils';
import type { QueryBuilder } from './types';
import type { QueryBuilderOperation as Operation } from './QueryBuilderOperation';
import { UpdateOperation } from './UpdateOperation';

interface BuilderClass {
  JoinSelector: RegExp;
  WhereSelector: RegExp;
}

const OrderSelector = /^orderBy/;
const OrderAndRangeSelector = /^(orderBy\w*|limit|offset)$/;
const RangeSelector = /^(limit|offset)$/;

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

  const modelClass = builder.modelClass();

  if (modelClass.getIdColumn() === null) {
    throw new Error(
      withRange
        ? `${modelClass.name} has no idColumn, which an update or a delete with limit() or offset() needs on this database: the rows are filtered by their ids in a subquery that has the limit.`
        : `${modelClass.name} has no idColumn, which an update or a delete with joins needs on this database: the rows are filtered by their ids in a subquery that has the joins.`,
    );
  }

  const idProp = modelClass.getIdRelationProperty();
  // The hooks of the context run for the subquery again. It gets the conditions
  // that they added here all the same, as it's a find: a hook that only adds them
  // to writes doesn't add them there.
  const subquery = modelClass
    .query()
    .childQueryOf(builder)
    .copySettingsOf(builder)
    .copyFrom(builder, builderClass.WhereSelector);
  copyJoins(subquery, builder);

  if (withRange) {
    // With joins, the limit counts the joined rows, like that of a select with
    // the same joins.
    subquery.copyFrom(builder, OrderAndRangeSelector);
    builder.clear(OrderAndRangeSelector);
  }

  subquery.select(idProp.refs(subquery));

  // MySQL and MariaDB compile the joins of updates and deletes, but have no
  // limit in them: such a write keeps its joins and where clauses, and the
  // subquery only picks the rows of the limit. Its values read the joined
  // tables as they do without a limit.
  const keepsJoins = isMySql(builder.unsafeKnex());

  // Elsewhere the values of an update read the joined row from a query of
  // their own, when there are joins: a write with only a limit has none.
  if (!keepsJoins && builder.isUpdate() && builder.has(builderClass.JoinSelector)) {
    setJoinedValueQuery(builder, idProp);
  }

  if (!keepsJoins) {
    builder.clear(builderClass.WhereSelector);
    builder.clear(builderClass.JoinSelector);
  }

  withWhereScope(builder, () => builder.whereInComposite(idProp.refs(builder), subquery));
}

// Whether an `onBuild` hook of the context of `builder`, like the one of
// `filters()`, added the operation, also inside another one, like the joins of
// `joinRelated()`.
function isFromContext(builder: QueryBuilder, op: Operation): boolean {
  const contextOperations = builder._contextOperations;
  return (
    contextOperations !== null &&
    (contextOperations.has(op) || op.isAncestorInSet(contextOperations))
  );
}

// Selects the operations of `builder` to copy to a subquery that is built with
// its context, like a child query: the hooks of the context run for it again.
function notFromContext(builder: QueryBuilder, selector: RegExp) {
  return builder._contextOperations === null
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

  if (builder._contextOperations === null || !builder.has(isContextJoin)) {
    return;
  }

  // The write removes its own ones after this.
  const contextJoins = builder.modelClass().query().copyFrom(builder, isContextJoin);

  subquery.onBuild((subquery: QueryBuilder) => {
    const added = subquery._contextOperations;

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
  const modelClass = builder.modelClass();
  // Forked, so that the alias doesn't become the alias of the update too.
  const valueQuery = modelClass
    .query()
    .childQueryOf(builder, { fork: true })
    .copySettingsOf(builder)
    .alias(JOINED_ROW_ALIAS)
    .copyFrom(builder, builderClass.WhereSelector);
  copyJoins(valueQuery, builder);

  valueQuery.whereComposite(idProp.refs(valueQuery), idProp.refs(builder));

  builder.forEachOperation(true, (op) => {
    if (op instanceof UpdateOperation) {
      op.joinedValueQuery = valueQuery;
    }
  });
}

const JOINED_ROW_ALIAS = 'objection_joined_row';

function hasLateralJoin(builder: QueryBuilder, knex: unknown): boolean {
  return !isMySql(knex) && builder.has(/joinLateral$/i);
}

// Runs after the `onBuild()` hooks of a write with joins, a limit or an offset.
// Those of the many-to-many writes have moved their joins, order and limit to
// a subquery already.
function filterJoinedWrite(builder: QueryBuilder): void {
  const isUpdate = builder.isUpdate();

  if (!isUpdate && !builder.isDelete()) {
    return;
  }

  const knex = builder.unsafeKnex();
  const summary = builder.operationsSummary() as { hasRangeOperation?: boolean };

  if (summary.hasRangeOperation && rangeNeedsIds(builder, isUpdate, isMySql(knex))) {
    filterJoinedWriteByIds(builder, true);
  } else if (isUpdate ? !isMySql(knex) : isSqlite(knex) || hasLateralJoin(builder, knex)) {
    // knex only compiles the joins of updates on MySQL, and those of deletes on
    // every database but SQLite. On Postgres it writes them as `using`, which
    // takes no raw SQL like that of a lateral join.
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
  return builder.has(builderClass.JoinSelector) || (!isUpdate && builder.has(OrderSelector));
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
  filterJoinedWrite,
  filterJoinedWriteByIds,
  notFromContext,
  OrderAndRangeSelector,
  RangeSelector,
};
