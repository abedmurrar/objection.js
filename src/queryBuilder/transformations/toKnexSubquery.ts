import { isMySql, isMariaDb, getMariaDbVersion } from '../../utils/knexUtils';
import type { QueryBuilder } from '../QueryBuilder';
import type { ObjectionToKnexConvertingOperation } from '../operations/ObjectionToKnexConvertingOperation';
import type { QueryBuilderOperation } from '../operations/QueryBuilderOperation';
import { JoinRelatedOperation } from '../operations/JoinRelatedOperation';
import { RelationExpression } from '../RelationExpression';
import { derivedTable, LIMITED_IDS_ALIAS, SAME_TABLE_ALIAS } from './derivedTable';
import { isFunction, isObject, isPlainObject, isString } from '../../utils/objectUtils';
import { hasQueryBuilderMarker } from '../../utils/markers';
import { isModelClass } from '../../utils/resolveModel';
import type { KnexBuilder, ModelClass } from '../operations/types';
import type { Relation } from '../../relations/Relation';

// The knex query of a subquery of `builder`.
function toKnexSubquery(subquery: QueryBuilder, builder: QueryBuilder): KnexBuilder {
  return readsTableOfWrite(subquery, builder)
    ? sameTableSubquery(subquery, builder)
    : toKnexBinding(subquery, builder);
}

// The knex query of a subquery in the bindings of `raw()`, `fn()` and the like.
// Those of an update or a delete stay as they are, see `pickRowsOfOwnTable()`:
// without an id, an error is better than rows that the write has changed already.
function toKnexBinding(subquery: QueryBuilder, builder: QueryBuilder): KnexBuilder {
  return readsTableOfInsert(subquery, builder)
    ? sameTableSubquery(subquery, builder)
    : (subquery.toKnexSubqueryOf(builder) as KnexBuilder);
}

function sameTableSubquery(subquery: QueryBuilder, builder: QueryBuilder): KnexBuilder {
  const table = derivedTable(subquery, SAME_TABLE_ALIAS, builder);

  // The name of a subquery that the write joins, which its conditions use.
  subquery.forEachOperation('as', (op) => {
    table.as((op as ObjectionToKnexConvertingOperation).args![0]);
  });

  return table;
}

// Whether `query` reads the table that `builder`, or the query it's a part of,
// updates or deletes from, on a database that doesn't allow it.
//
// MySQL doesn't allow queries like this:
//
//   update foo set bar = 1 where id in (select id from foo)
//
// because the subquery is for the same table `foo` as the parent update query.
// The same goes for delete queries too. In a derived table it's fine:
//
//   update foo set bar = 1 where id in (select * from (select id from foo) as ids)
//
// In a where group or a join callback `builder` is a partial builder, which the
// loop below walks past.
function readsTableOfWrite(query: QueryBuilder, builder: QueryBuilder): boolean {
  const knex = builder.$$fields.knex();
  const isRejected = rejectsSameTableSubqueries(knex);

  if (!isRejected && !isMariaDb(knex)) {
    return false;
  }

  let parentQuery: QueryBuilder | null = builder;

  // Subqueries in where groups and join clauses are converted with a
  // partial builder (or a `JoinBuilder`) as their parent. Walk up to the
  // query that they belong to.
  while (
    parentQuery &&
    (typeof parentQuery.isUpdate !== 'function' ||
      (parentQuery.isPartial() && parentQuery.parentQuery()))
  ) {
    parentQuery = parentQuery.parentQuery() as QueryBuilder | null;
  }

  // MySQL doesn't allow them in the subquery that picks the rows of a write
  // with a limit either, though that one is a derived table.
  if (isRejected && parentQuery && picksLimitedRows(parentQuery)) {
    while (parentQuery && !parentQuery.isUpdate() && !parentQuery.isDelete()) {
      parentQuery = parentQuery.parentQuery() as QueryBuilder | null;
    }
  }

  // Only updates and deletes have the restriction, for subqueries that read or
  // join their table. MariaDB before 11.1 has it for a delete of several tables, see
  // `writeAsJoin()`. There only the subquery of a many-to-many delete goes into a
  // derived table: it's known to use no column of the deleted row. So are the ones of a
  // delete with an alias or a join, see `pickRowsOfOwnTable()`.
  return (
    parentQuery !== null &&
    (isRejected
      ? parentQuery.isUpdate() || parentQuery.isDelete()
      : isMariaDbDeleteOfTables(parentQuery) ||
        (parentQuery.isDelete() &&
          isMariaDbBefore(knex, 11, 1) &&
          parentQuery.has((op: QueryBuilderOperation) => op.hasConditionsInSubquery))) &&
    (parentQuery.tableName() === ownTableOf(query) ||
      hasJoinsToTable(query, parentQuery.tableName()))
  );
}

// Whether `query` is in the values of an insert of one row into a table that it
// reads. MySQL doesn't allow this either, except in a derived table:
//
//   insert into foo (bar) values ((select max(bar) from foo))
//
// With several rows, a derived table would read the rows before its own too, which
// the other databases don't: MySQL's error is better than another value.
function readsTableOfInsert(query: QueryBuilder, builder: QueryBuilder): boolean {
  return (
    // A `JoinBuilder` has no `isInsert()`.
    isFunction(builder.isInsert) &&
    builder.isInsert() &&
    builder.has(insertsOneRow) &&
    rejectsSameTableSubqueries(builder.$$fields.knex()) &&
    valueReadsTable(query, builder.tableName())
  );
}

function picksLimitedRows(query: QueryBuilder): boolean {
  const op = query.findOperation('as') as ObjectionToKnexConvertingOperation | null;
  return op !== null && op.args !== null && op.args[0] === LIMITED_IDS_ALIAS;
}

function insertsOneRow(op: QueryBuilderOperation): boolean {
  return (op as { models?: unknown[] }).models?.length === 1;
}

// MariaDB 10.3.2+ allows these subqueries. Wrapping them would break
// correlated subqueries, since MariaDB doesn't support outer references in
// derived tables (MySQL 8.0.14+ does). Without a knex instance or a
// transaction the database isn't known.
function rejectsSameTableSubqueries(knex: unknown): boolean {
  if (!isMySql(knex)) {
    return false;
  } else if (!isMariaDb(knex)) {
    return true;
  }

  return isMariaDbBefore(knex, 10, 3);
}

// MariaDB before 11.6 has no alias in a delete of one table, so that one is written as
// a delete of several tables, which has one: `delete a from items as a where ...`. The
// version isn't always known, so newer ones get the same. That form has no `returning`,
// order or limit, and older versions reject a subquery in it that reads its table.
function isMariaDbDeleteWithAlias(builder: QueryBuilder): boolean {
  return (
    // Few queries have an alias, and every delete asks.
    builder.$$fields.context.aliasMap !== null &&
    isMariaDb(builder.$$fields.knex()) &&
    builder.alias() !== null &&
    builder.isDelete() &&
    !builder.has('returning')
  );
}

// Whether `builder` is a delete of several tables on a MariaDB that rejects a subquery
// in it that reads its table, which the versions before 11.1 do.
function isMariaDbDeleteOfTables(builder: QueryBuilder): boolean {
  return (
    isMariaDb(builder.$$fields.knex()) &&
    (isMariaDbDeleteWithAlias(builder) ||
      (builder.$$fields.summary().hasJoinOperation &&
        builder.isDelete() &&
        isMariaDbBefore(builder.$$fields.knex(), 11, 1)))
  );
}

// A MariaDB without a known version is assumed to be a current one.
function isMariaDbBefore(knex: unknown, major: number, minor: number): boolean {
  const version = getMariaDbVersion(knex);
  return version !== null && (version[0] < major || (version[0] === major && version[1] < minor));
}

type WhereCallback = (this: QueryBuilder, builder: QueryBuilder) => void;

// Whether a condition of `query` has a subquery that reads the table `tableName`, or
// any subquery if that's null.
function conditionsReadTable(query: QueryBuilder, tableName: string | null): boolean {
  const { WhereSelector } = query.constructor as typeof QueryBuilder;

  return query.has((op: QueryBuilderOperation) => {
    const { args } = op as ObjectionToKnexConvertingOperation;

    return (
      Array.isArray(args) &&
      WhereSelector.test(op.name as string) &&
      args.some((arg) =>
        isFunction(arg) && !isModelClass(arg)
          ? conditionsReadTable(whereGroupOf(arg as WhereCallback, query), tableName)
          : valueReadsTable(arg, tableName),
      )
    );
  });
}

function whereGroupOf(callback: WhereCallback, query: QueryBuilder): QueryBuilder {
  const group = (query.constructor as typeof QueryBuilder).forClass(query.modelClass());
  group.isPartial(true).subqueryOf(query);
  callback.call(group, group);
  return group;
}

// Whether `value`, an argument or a value of a write, is or has a subquery that
// reads the table `tableName`, or any subquery if that's null.
function valueReadsTable(value: unknown, tableName: string | null): boolean {
  if (!isObject(value)) {
    return false;
  } else if (Array.isArray(value)) {
    return value.some((item) => valueReadsTable(item, tableName));
  } else if (hasQueryBuilderMarker(value)) {
    const query = value as QueryBuilder;

    return (
      tableName === null ||
      fromReadsTable(query, tableName) ||
      hasJoinsToTable(query, tableName) ||
      conditionsReadTable(query, tableName)
    );
  } else if (isPlainObject(value)) {
    return valueReadsTable(Object.values(value), tableName);
  }

  // The bindings of `raw()`, `fn()` and expressions like `ref('id').in(query)`.
  return valueReadsTable((value as { _args?: unknown })._args, tableName);
}

// The table of `query`, or null for a query of a class without one, like
// `Model.query().from(subquery)`.
function ownTableOf(query: QueryBuilder): string | null {
  return query.modelClass().tableName === null ? null : query.tableName();
}

// Whether `query` reads the table `tableName` itself, or in a subquery that it has in
// its `from()`.
function fromReadsTable(query: QueryBuilder, tableName: string): boolean {
  const from = query.$$fields.summary().lastFromOperation;

  return (
    ownTableOf(query) === tableName ||
    (from !== null && valueReadsTable((from as { args?: unknown }).args, tableName))
  );
}

// Whether `query` joins the table `tableName`, which MySQL rejects in a subquery
// of an update or a delete of that table, also under an alias.
function hasJoinsToTable(query: QueryBuilder, tableName: string): boolean {
  let found = false;

  query.forEachOperation(
    (query.constructor as typeof QueryBuilder).JoinSelector,
    (op): boolean | void => {
      if (op instanceof JoinRelatedOperation) {
        found = joinRelatedReadsTable(query, op, tableName);
      } else if (op.name === 'joinRaw') {
        // Raw SQL can join any table. Its first word isn't a table name.
        found = true;
      } else {
        // The other join operations are `KnexOperation`s, which have `args`.
        const args = (op as ObjectionToKnexConvertingOperation).args;
        found =
          args !== undefined &&
          args !== null &&
          args.length > 0 &&
          joinTargetIsTable(args[0], tableName);
      }

      if (found) {
        return false;
      }
    },
  );

  return found;
}

// The first argument of `join()`: a table name, maybe with an alias
// (`'persons as p'`), an alias object (`{ p: 'persons' }`), a model class, a
// subquery or raw SQL, which can read any table.
function joinTargetIsTable(target: unknown, tableName: string): boolean {
  if (isString(target)) {
    return isTableName(target.trim().split(/\s+/)[0], tableName);
  } else if (isObject(target) && (target as QueryBuilder).isObjectionQueryBuilderBase) {
    const subquery = target as QueryBuilder;
    return fromReadsTable(subquery, tableName) || hasJoinsToTable(subquery, tableName);
  } else if (isFunction(target) && isFunction((target as ModelClass).getTableName)) {
    return (target as ModelClass).getTableName() === tableName;
  } else if (isPlainObject(target)) {
    return Object.values(target as object).some((value) => joinTargetIsTable(value, tableName));
  }

  // Raw SQL, or something else that isn't known.
  return true;
}

function isTableName(name: string, tableName: string): boolean {
  return name === tableName || name.endsWith(`.${tableName}`);
}

// The tables that the joins of `joinRelated()` read: the related tables and
// the join tables of the relations, and those of the nested relations.
function joinRelatedReadsTable(
  query: QueryBuilder,
  op: JoinRelatedOperation,
  tableName: string,
): boolean {
  const visit = (expr: RelationExpression, modelClass: ModelClass, depth: number): boolean => {
    let found = false;

    // Recursive expressions repeat the same tables.
    if (depth > 16) {
      return false;
    }

    expr.forEachChildExpression(modelClass, (childExpr, relation) => {
      if (found || relation === null) {
        return;
      }

      const rel = relation as Relation;

      if (
        query.tableNameFor(rel.relatedModelClass.getTableName()) === tableName ||
        (rel.joinTable !== null && rel.joinTable !== undefined && rel.joinTable === tableName)
      ) {
        found = true;
      } else {
        found = visit(childExpr, rel.relatedModelClass as ModelClass, depth + 1);
      }
    });

    return found;
  };

  return op.calls.some((call) =>
    visit(RelationExpression.create(call.expression), query.modelClass(), 0),
  );
}

export {
  conditionsReadTable,
  hasJoinsToTable,
  isMariaDbBefore,
  isMariaDbDeleteOfTables,
  isMariaDbDeleteWithAlias,
  rejectsSameTableSubqueries,
  toKnexBinding,
  toKnexSubquery,
  valueReadsTable,
};
