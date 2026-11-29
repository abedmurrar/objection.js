import { withWhereScope } from '../whereScopes';
import { isMySql, isSqlite } from '../../utils/knexUtils';
import type { QueryBuilder } from './types';

interface BuilderClass {
  JoinSelector: RegExp;
  WhereSelector: RegExp;
}

// knex leaves the joins out of updates on every database but MySQL, so an
// update with joins changed every row that its where clauses matched without
// the joined tables, or all the rows when it had none. Deletes with joins don't
// compile on SQLite. Such a write filters its rows by their ids in a subquery
// that has the joins and the where clauses instead.
function filterJoinedWriteByIds(builder: QueryBuilder): void {
  const builderClass = builder.constructor as unknown as BuilderClass;

  if (!builder.has(builderClass.JoinSelector)) {
    return;
  }

  const modelClass = builder.modelClass();

  if (modelClass.getIdColumn() === null) {
    throw new Error(
      `${modelClass.name} has no idColumn, which an update or a delete with joins needs on this database: the rows are filtered by their ids in a subquery that has the joins.`,
    );
  }

  const idProp = modelClass.getIdRelationProperty();
  // The subquery is built with the context of the query, so its `onBuild`
  // hooks add their joins and where clauses to it again: the ones they added
  // here aren't copied, which put them in the subquery twice.
  const contextOperations = builder._contextOperations;
  const notFromContext = (selector: RegExp) =>
    contextOperations === null
      ? selector
      : (op: { name: string | null }) =>
          selector.test(op.name as string) && !contextOperations.has(op as never);
  const subquery = modelClass
    .query()
    .childQueryOf(builder)
    .copyFrom(builder, notFromContext(builderClass.JoinSelector))
    .copyFrom(builder, notFromContext(builderClass.WhereSelector));

  subquery.select(idProp.refs(subquery));

  builder.clear(builderClass.WhereSelector);
  builder.clear(builderClass.JoinSelector);

  withWhereScope(builder, () => builder.whereInComposite(idProp.refs(builder), subquery));
}

// Runs after the `onBuild()` hooks of a write with joins. Those of the
// many-to-many writes have moved their joins to a subquery already.
function filterJoinedWrite(builder: QueryBuilder): void {
  const knex = builder.unsafeKnex();

  // knex only compiles the joins of updates on MySQL, and those of deletes on
  // every database but SQLite.
  if (builder.isUpdate() ? !isMySql(knex) : builder.isDelete() && isSqlite(knex)) {
    filterJoinedWriteByIds(builder);
  }
}

export { filterJoinedWrite, filterJoinedWriteByIds };
