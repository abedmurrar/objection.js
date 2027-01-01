import { QueryBuilderOperation } from './QueryBuilderOperation';
import { RelationFindOperation } from '../../relations/RelationFindOperation';
import { getWindowOrder, rowNumberColumn } from './windowOrder';
import { JoinEagerOperation } from './eager/JoinEagerOperation';
import type { KnexBuilder, OperationOptions, QueryBuilder } from './types';
import type { Relation } from '../../relations/Relation';
import type { RelationProperty } from '../../relations/RelationProperty';

// The alias of the numbered rows in the filter, and the prefix of its keys.
// Without underscores, so that column name mappers don't change them.
const numberedAlias = 'objectiontmpnumbered';
const keyAlias = 'objectiontmpkey';

// `limitPerParent(n)`: the first `n` related rows of each owner, in the order of
// the query, in a query of a relation. The query already finds the related rows
// of its owners. This keeps the rows whose number among the rows of their owner
// is at most `n`, with a filter of the keys of these rows:
//
//   where (keys) in (
//     select keys from (
//       select keys, row_number() over (partition by owner key order by ...)
//       from <the query's tables and where clauses>
//     ) where row number <= n
//   )
//
// The keys are the id of the related row, and for a many-to-many relation
// also the owner key of its join row, since the row can belong to more owners
// and be among the first `n` of only some of them.
//
// An owner can have the same related row more than once through the join table,
// like an actor with two parts in a movie, and these keys don't tell its rows
// apart. So a many-to-many relation joins its join table with the numbers of
// its rows, see `numberJoinTable()`, and filters them by the number:
//
//   from related inner join (
//     select join_table.*, row_number() over (...) from <as above>
//   ) as join_table on ... where join_table.row number <= n
//
// Not in every query, see `canNumberJoinTable()`.
class LimitPerParentOperation extends QueryBuilderOperation {
  declare limit: number;
  // Set while the filter's query is built from the operations of the query,
  // which this operation is one of.
  declare buildingFilter: boolean;
  // Whether the join of the relation's join table has the numbers of its rows.
  declare joinTableIsNumbered: boolean;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);
    this.limit = 0;
    this.buildingFilter = false;
    this.joinTableIsNumbered = false;
  }

  onAdd(_: QueryBuilder, args: unknown[]): boolean {
    const [limit] = args;

    if (!Number.isSafeInteger(limit) || (limit as number) < 0) {
      throw new Error(
        `limitPerParent(): the limit must be a non-negative integer, got ${String(limit)}.`,
      );
    }

    this.limit = limit as number;
    return true;
  }

  onBuild(builder: QueryBuilder): void {
    if (!builder.isFind() || builder.findOperation(RelationFindOperation) === null) {
      throw new Error(
        'limitPerParent() can only be used in a find query of a relation, like in a modifier of ' +
          'withGraphFetched() or in $relatedQuery() and relatedQuery().for().' +
          (isInJoinedGraph(builder)
            ? ' This query has withGraphJoined(), which joins all the relations of its graph, ' +
              'also those of withGraphFetched().'
            : ''),
      );
    }
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    if (this.buildingFilter) {
      return knexBuilder;
    }

    const relation = builder.findOperation(RelationFindOperation)!.relation;

    if (this.joinTableIsNumbered && canNumberJoinTable(builder, relation)) {
      const joinTable = builder.tableRefFor(relation.joinTableModelClass!);
      return knexBuilder.where(`${joinTable}.${rowNumberColumn}`, '<=', this.limit);
    }

    const keys = keyColumns(builder, relation);

    return knexBuilder.whereIn(
      keys.length === 1 ? keys[0] : keys,
      this.filterQuery(builder, relation, keys),
    );
  }

  // What a many-to-many relation joins in place of `joinTable`, its join table
  // or a subquery of it. The other operations of the query are only known when
  // it's built.
  numberJoinTable(
    relation: Relation,
    joinTable: string | QueryBuilder,
  ): { toKnexRaw(builder: QueryBuilder): unknown } {
    this.joinTableIsNumbered = true;

    return {
      toKnexRaw: (builder) => {
        if (this.buildingFilter || !canNumberJoinTable(builder, relation)) {
          return typeof joinTable === 'string'
            ? joinTable
            : joinTable.subqueryOf(builder).toKnexQuery();
        }

        const tableRef = builder.tableRefFor(relation.joinTableModelClass!);
        return this.numberedQuery(builder, relation, [`${tableRef}.*`]).as(tableRef);
      },
    };
  }

  // The keys of the first `n` rows of each owner.
  filterQuery(builder: QueryBuilder, relation: Relation, keys: string[]): KnexBuilder {
    const aliases = keys.map((_, i) => `${keyAlias}${i}`);
    const numbered = this.numberedQuery(
      builder,
      relation,
      keys.map((key, i) => `${key} as ${aliases[i]}`),
    );

    return builder
      .knex()
      .queryBuilder()
      .select(aliases.map((alias) => `${numberedAlias}.${alias}`))
      .from(numbered.as(numberedAlias))
      .where(`${numberedAlias}.${rowNumberColumn}`, '<=', this.limit);
  }

  // `selects` of all the rows of the query, with their number among the rows of
  // their owner. The rows are the ones before a `groupBy()`, which groups the first
  // ones, and without those of a `union()`, which have no owner.
  numberedQuery(builder: QueryBuilder, relation: Relation, selects: string[]): KnexBuilder {
    let numbered: KnexBuilder;

    this.buildingFilter = true;

    try {
      numbered = builder.executeOnBuildKnex(builder.knex().queryBuilder()) as KnexBuilder;
    } finally {
      this.buildingFilter = false;
    }

    if (builder.$$fields.summary().lastFromOperation === null) {
      const table = builder.tableName();
      const tableRef = builder.tableRef();
      numbered.table(table === tableRef ? table : `${table} as ${tableRef}`);
    }

    const order = joinTableOrder(builder, relation, getWindowOrder(builder, builder.tableRef()));
    const partition = columnsOf(builder, ownerKeyOf(relation));

    return numbered
      .clear('union')
      .clearGroup()
      .clearHaving()
      .clearSelect()
      .clearOrder()
      .clear('limit')
      .clear('offset')
      .select(selects)
      .rowNumber(rowNumberColumn, (window: any) => window.orderBy(order).partitionBy(partition));
  }

  clone(): this {
    const clone = super.clone();
    clone.limit = this.limit;
    clone.buildingFilter = false;
    clone.joinTableIsNumbered = this.joinTableIsNumbered;
    return clone;
  }
}

// Whether the query is the one of a relation that `withGraphJoined()` joins.
function isInJoinedGraph(builder: QueryBuilder): boolean {
  const { parentQuery } = builder.$$fields;
  return parentQuery !== null && parentQuery.has(JoinEagerOperation);
}

// Whether the query can join the numbered rows of its join table. Not with more
// joins, and not when it selects all the columns of the join table, which would
// be the numbers too.
function canNumberJoinTable(builder: QueryBuilder, relation: Relation): boolean {
  const joinTable = builder.tableRefFor(relation.joinTableModelClass!);
  let numJoins = 0;

  builder.forEachOperation(/join/i, () => {
    numJoins += 1;
  });

  return (
    numJoins === 1 &&
    !builder
      .findAllSelections()
      .some(({ table, column }) => column === '*' && (!table || table === joinTable))
  );
}

// The property of the owner key that the related rows of an owner have: the
// owner columns of the join row for a many-to-many relation, and otherwise the
// columns of the related row that refer to the owner.
function ownerKeyOf(relation: Relation): RelationProperty {
  return relation.joinTable ? relation.joinTableOwnerProp! : relation.relatedProp;
}

// The query can order by the extra columns of the join table of a many-to-many
// relation by the names that it selects them as, which the window doesn't have.
// `getWindowOrder()` gives them the related table, so they get the join table's.
function joinTableOrder(
  builder: QueryBuilder,
  relation: Relation,
  order: ReturnType<typeof getWindowOrder>,
): ReturnType<typeof getWindowOrder> {
  const extras: { joinTableCol: string; aliasCol: string }[] =
    (relation as { joinTableExtras?: { joinTableCol: string; aliasCol: string }[] })
      .joinTableExtras ?? [];

  if (extras.length === 0) {
    return order;
  }

  const tableRef = builder.tableRef();
  const joinTableRef = builder.tableRefFor(relation.joinTableModelClass!);

  return order.map((item) => {
    const extra = extras.find((it) => item.column === `${tableRef}.${it.aliasCol}`);
    return extra ? { ...item, column: `${joinTableRef}.${extra.joinTableCol}` } : item;
  });
}

// The keys of the rows that the filter keeps, see `LimitPerParentOperation`.
function keyColumns(builder: QueryBuilder, relation: Relation): string[] {
  const modelClass = relation.relatedModelClass;
  const tableRef = builder.tableRefFor(modelClass);
  const ids = modelClass.getIdColumnArray().map((col: string) => `${tableRef}.${col}`);

  return relation.joinTable ? [...columnsOf(builder, relation.joinTableOwnerProp!), ...ids] : ids;
}

function columnsOf(builder: QueryBuilder, prop: RelationProperty): string[] {
  const tableRef = builder.tableRefFor(prop.modelClass);
  return prop.cols.map((col: string) => `${tableRef}.${col}`);
}

export { LimitPerParentOperation };
