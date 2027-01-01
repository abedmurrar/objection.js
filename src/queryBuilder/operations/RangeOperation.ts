import { QueryBuilderOperation } from './QueryBuilderOperation';
import { WhereInEagerOperation } from './eager/WhereInEagerOperation';
import { orderPageByIds } from './pageOrder';
import type { OperationOptions, QueryBuilder } from './types';

class RangeOperation extends QueryBuilderOperation {
  declare resultSizeBuilder: QueryBuilder | null;
  // The total, when the rows of the page tell it.
  declare total: number | null;
  // The count, when it has started before the relations are loaded.
  declare count: Promise<number> | null;

  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);
    this.resultSizeBuilder = null;
    this.total = null;
    this.count = null;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    if (args.length === 2) {
      const start = args[0] as number;
      const end = args[1] as number;

      // Not a number, like `range('abc', 9)` from a request, left the limit and
      // the offset out, and the query read every row.
      if (!(start >= 0) || !(end - start + 1 >= 0) || end === Infinity) {
        throw new Error(
          `range(): start and end must be integers with 0 <= start <= end + 1, got ${String(start)} and ${String(end)}.`,
        );
      }

      // Need to set these here instead of `onBuildKnex` so that they
      // don't end up in the resultSize query.
      builder.limit(end - start + 1).offset(start);
    }

    return true;
  }

  onBefore1(builder: QueryBuilder, result: unknown): unknown {
    // The total is counted with a query of the rows, which a write doesn't
    // have: the count was a syntax error, like `select count(*) from delete ...`.
    if (!builder.isFind()) {
      throw new Error(
        'page() and range() can only be used in a find query, as they count the rows that the query finds. ' +
          'Use limit() and offset() in an update or a delete.',
      );
    }

    this.resultSizeBuilder = builder.clone();
    return super.onBefore1(builder, result);
  }

  // Before the hooks of the query, which can add and remove rows.
  onAfter1(builder: QueryBuilder, result: unknown): unknown {
    this.total = Array.isArray(result) ? builder._totalOfRows(result.length) : null;

    if (this.total === null && countsWithGraph(builder)) {
      this.count = countRows(this.resultSizeBuilder as QueryBuilder);
      // Its error is for `onAfter3()`, which comes later.
      this.count.catch(() => {});
    }

    return result;
  }

  async onAfter3(_: QueryBuilder, results: unknown): Promise<{ results: unknown; total: number }> {
    const resultSize =
      this.total ?? (await (this.count ?? countRows(this.resultSizeBuilder as QueryBuilder)));

    return {
      results,
      // `parseInt` converts the number to a string first, as it always has.
      total: parseInt(resultSize as unknown as string, 10),
    };
  }

  // A query that fails rejects once the count has settled too, like the queries of its
  // relations wait for each other: nothing of it still runs then.
  async onError(_: QueryBuilder, error: unknown): Promise<never> {
    await this.count?.catch(() => {});
    throw error;
  }

  clone(): this {
    const clone = super.clone();
    clone.resultSizeBuilder = this.resultSizeBuilder;
    clone.total = this.total;
    return clone;
  }
}

// Whether the count runs at the same time as the queries that load the relations of the
// page. In a transaction, which has one connection, they would only wait for it.
function countsWithGraph(builder: QueryBuilder): boolean {
  const knex = builder.$$fields.knex();

  return (
    builder.has(WhereInEagerOperation) &&
    !(knex as { isTransaction?: boolean }).isTransaction &&
    builder.$$fields.modelClass.getConcurrency(knex) > 1
  );
}

// Async, so that a `resultSize()` of an app that throws rejects.
async function countRows(builder: QueryBuilder): Promise<number> {
  return builder.resultSize();
}

// The range of a class with `static orderPagesById`. A class of its own, as a query
// whose operations have no `onBuild()` is built with fewer steps.
class OrderedRangeOperation extends RangeOperation {
  // The count has no sort, so nothing is added to it.
  onBuild(builder: QueryBuilder): void {
    if (builder.isFind()) {
      orderPageByIds(builder);
    }
  }
}

export { OrderedRangeOperation };
export { RangeOperation };
