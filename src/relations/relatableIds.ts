import { hasFiltersToApply } from '../queryBuilder/filters';
import { hasConditions } from '../queryBuilder/QueryBuilder';
import { hasHooks } from '../queryBuilder/operations/fetchWithReturning';
import { withWhereScope } from '../queryBuilder/whereScopes';
import type { Operation } from '../queryBuilder/QueryBuilderOperationSupport';
import type { Relation, RelationQueryBuilder } from './Relation';

// The ones of `ids`, the ids of a `relate()`, that it may relate: those of the rows that
// its `where()` clauses, joins and hooks, and the filters of the related model class, find.
// All of them, without a query, when it has none of these.
//
// The rows are looked up before the write: an insert of join rows can't have a condition,
// and MySQL has none for an update that reads its own table, like in a relation from
// people to people. `valuesOf()` gives the values of the key of an id.
function relatableIds<Id>(
  builder: RelationQueryBuilder,
  relation: Relation,
  ids: Id[],
  valuesOf: (id: Id) => unknown[],
): Id[] | Promise<Id[]> {
  const { JoinSelector, WhereSelector } = builder.constructor;
  const hooks = ownHooks(builder, relation);

  if (
    ids.length === 0 ||
    (hooks.length === 0 &&
      !builder.has(WhereSelector) &&
      !builder.has(JoinSelector) &&
      !hasFiltersToApply(builder) &&
      !hasHooks(builder.context().onBuild))
  ) {
    return ids;
  }

  const rows = relation.relatedModelClass
    .query()
    .childQueryOf(builder)
    .copySettingsOf(builder)
    .copyFrom(builder, JoinSelector)
    .copyFrom(builder, WhereSelector)
    .copyFrom(builder, (op: Operation) => hooks.includes(op));

  // A hook that only adds a `returning()` leaves no row out.
  return hasConditions(rows) ? findIds(rows, relation, ids, valuesOf) : ids;
}

// The `onBuild()` hooks of the query itself, without those that every query of the model
// class starts with, like the one of a plugin.
function ownHooks(builder: RelationQueryBuilder, relation: Relation): Operation[] {
  const hooks = hooksOf(builder);

  return hooks.length === 0
    ? hooks
    : hooks.slice(hooksOf(relation.relatedModelClass.query()).length);
}

function hooksOf(query: RelationQueryBuilder): Operation[] {
  const hooks: Operation[] = [];
  query.forEachOperation('onBuild', (op: Operation) => {
    hooks.push(op);
  });
  return hooks;
}

async function findIds<Id>(
  rows: RelationQueryBuilder,
  relation: Relation,
  ids: Id[],
  valuesOf: (id: Id) => unknown[],
): Promise<Id[]> {
  const { relatedProp } = relation;
  const keyOf = (values: unknown[]) => JSON.stringify(values.map(String));
  const find = (some: Id[]): Promise<object[]> => {
    const query = rows.clone();
    const refs = relatedProp.refs(query);

    // In a scope of its own, so that an `orWhere()` of the query can't find other ids.
    withWhereScope(query, () => query.whereInComposite(refs, some.map(valuesOf)));
    return query.select(refs);
  };

  const found = new Set((await find(ids)).map((row) => keyOf(relatedProp.getProps(row))));
  const relatable: Id[] = [];

  for (const id of ids) {
    // Only the database knows another spelling of a key, like `US` for `us` on MySQL.
    if (found.has(keyOf(valuesOf(id))) || (await find([id])).length !== 0) {
      relatable.push(id);
    }
  }

  return relatable;
}

export { relatableIds };
