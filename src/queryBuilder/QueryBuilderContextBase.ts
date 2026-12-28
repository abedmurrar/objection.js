import { InternalOptions } from './InternalOptions';
import type { SqlTags } from './sqlTags';
import type { QueryBuilderOperationSupport } from './QueryBuilderOperationSupport';
import type { KnexInstance } from './operations/types';
import type { QueryBuilderUserContext } from './QueryBuilderUserContext';

class QueryBuilderContextBase {
  declare userContext: QueryBuilderUserContext;
  declare options: InternalOptions;
  // `knex(undefined)` stores undefined.
  declare knex: KnexInstance | null | undefined;

  declare aliasMap: Map<string, string> | null;
  declare tableMap: Map<string, string> | null;

  // Whether a query that shares this context called `timeout()` or
  // `options()`. The queries it starts look for those settings only then, so
  // the others don't pay for the search.
  declare knexSettings: boolean;

  // The AbortSignal of `signal()`, which the queries that share this context
  // run under: the query that called it and the queries it starts.
  declare signal: AbortSignal | null;

  // The tags of `sqlTags()`, which the queries that share this context add to
  // their SQL.
  declare sqlTags: SqlTags | null;

  // Whether the queries that share this context run on the primary instead of
  // a read replica: set by `usePrimary()`, and by a query that writes or locks
  // rows, for the queries it starts. See `replicas.ts`.
  declare primary: boolean;

  constructor(builder?: QueryBuilderOperationSupport) {
    // `userContext` and `options` are only null in the copy that `clone()`
    // creates, which assigns them right away.
    this.userContext = (
      builder
        ? new (builder.constructor as typeof QueryBuilderOperationSupport).QueryBuilderUserContext(
            builder,
          )
        : null
    )!;
    this.options = (
      builder ? new (this.constructor as typeof QueryBuilderContextBase).InternalOptions() : null
    )!;
    this.knex = null;

    this.aliasMap = null;
    this.tableMap = null;
    this.knexSettings = false;
    this.signal = null;
    this.sqlTags = null;
    this.primary = false;
  }

  static get InternalOptions(): typeof InternalOptions {
    return InternalOptions;
  }

  // `builder` is the query of this context.
  setKnex(builder: QueryBuilderOperationSupport, knex: KnexInstance | null | undefined): void {
    this.knex = knex;

    // A clone has the user context of its original, whose `transaction` is the
    // connection of the original.
    if (!this.userContext.isOf(builder)) {
      this.userContext = this.userContext.copyFor(builder);
    }
  }

  clone(): this {
    const ctx = new (this.constructor as new () => this)();

    ctx.userContext = this.userContext;
    ctx.options = this.options.clone();
    ctx.knex = this.knex;

    ctx.aliasMap = this.aliasMap;
    ctx.tableMap = this.tableMap;
    ctx.knexSettings = this.knexSettings;
    ctx.signal = this.signal;
    ctx.sqlTags = this.sqlTags;
    ctx.primary = this.primary;

    return ctx;
  }
}

export { QueryBuilderContextBase };
