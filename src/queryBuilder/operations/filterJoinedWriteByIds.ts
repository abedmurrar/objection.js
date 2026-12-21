import { withWhereScope } from '../whereScopes';
import { isMySql, isSqlite } from '../../utils/knexUtils';
import type { QueryBuilder } from './types';
import { UpdateOperation } from './UpdateOperation';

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

  if (builder.isUpdate()) {
    setJoinedValueQuery(builder, idProp, notFromContext);
  }

  builder.clear(builderClass.WhereSelector);
  builder.clear(builderClass.JoinSelector);

  withWhereScope(builder, () => builder.whereInComposite(idProp.refs(builder), subquery));
}

// The values of an update can read the joined tables, like
// `patch({ mentorId: ref('actedIn.directorId') })`. They're read from a query
// of the same row with the joins: the table is aliased there, and the row is
// the one whose id is the id of the updated row.
function setJoinedValueQuery(
  builder: QueryBuilder,
  idProp: ReturnType<ReturnType<QueryBuilder['modelClass']>['getIdRelationProperty']>,
  notFromContext: (selector: RegExp) => RegExp | ((op: { name: string | null }) => boolean),
): void {
  const builderClass = builder.constructor as unknown as BuilderClass;
  const modelClass = builder.modelClass();
  // Forked, so that the alias doesn't become the alias of the update too.
  const valueQuery = modelClass
    .query()
    .childQueryOf(builder, { fork: true })
    .alias(JOINED_ROW_ALIAS)
    .copyFrom(builder, notFromContext(builderClass.JoinSelector))
    .copyFrom(builder, notFromContext(builderClass.WhereSelector));

  valueQuery.whereComposite(idProp.refs(valueQuery), idProp.refs(builder));

  builder.forEachOperation(true, (op) => {
    if (op instanceof UpdateOperation) {
      op.joinedValueQuery = valueQuery;
    }
  });
}

const JOINED_ROW_ALIAS = 'objection_joined_row';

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
