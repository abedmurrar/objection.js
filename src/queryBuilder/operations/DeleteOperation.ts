import { QueryBuilderOperation } from './QueryBuilderOperation';
import { callStaticBeforeHook, callStaticAfterHook } from '../StaticHookArguments';
import { afterReturn } from '../../utils/promiseUtils';
import { isSqlite } from '../../utils/knexUtils';
import { patchCompiler } from '../compilerPatches';
import { isMariaDbDeleteWithAlias } from '../transformations/toKnexSubquery';
import type { KnexCompiler } from '../compilerPatches';
import type { KnexBuilder, QueryBuilder } from './types';

class DeleteOperation extends QueryBuilderOperation {
  onBefore2(builder: QueryBuilder, result: unknown): unknown {
    return afterReturn(callStaticBeforeHook(builder, 'beforeDelete'), result);
  }

  // knex leaves the offset out of deletes, and their order on MySQL. Deletes
  // with an offset, or with an order and a limit, filter their rows by their
  // ids in a subquery that has them instead, see `filterJoinedWriteByIds.ts`.
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const query = knexBuilder.delete();

    // The knex query has the client, which is cheaper to read than
    // `builder.knex()` on every delete.
    if (isSqlite(query) && builder.has(/returning/)) {
      patchCompiler(query, sqliteDeleteReturning);
    } else if (isMariaDbDeleteWithAlias(builder)) {
      patchCompiler(query, mariaDbDeleteWithAlias);
    }

    return query;
  }

  onAfter2(builder: QueryBuilder, result: unknown): unknown {
    return callStaticAfterHook(builder, 'afterDelete', result);
  }

  toFindOperation(): QueryBuilderOperation | null {
    return null;
  }
}

// knex 3.3 leaves `returning` out of deletes on SQLite, which has it since 3.35,
// and resolves them with the number of deleted rows. The delete gets its
// `returning` clause here, and the method `update`: knex's SQLite clients run
// an update with `returning` as a statement that reads rows, and resolve it
// with them, where they run a delete as one that reads none.
function sqliteDeleteReturning(compiler: KnexCompiler): void {
  const del = compiler.del as () => string;

  compiler.del = function (this: KnexCompiler): unknown {
    const sql = del.call(this);
    const returning = this.single.returning;

    if (!returning || sql === '') {
      return sql;
    }

    return {
      sql: sql + (this._returning as (value: unknown) => string)(returning),
      returning,
      method: 'update',
    };
  };
}

// Writes "delete from `items` as `a`" as "delete `a` from `items` as `a`".
function mariaDbDeleteWithAlias(compiler: KnexCompiler): void {
  const del = compiler.del as () => unknown;

  compiler.del = function (this: KnexCompiler): unknown {
    const sql = del.call(this);
    const table = this.tableName as string;
    const start = `delete from ${table}`;
    const index = typeof sql === 'string' ? sql.indexOf(start) : -1;

    if (index === -1) {
      return sql;
    }

    const alias = table.slice(table.lastIndexOf('` as `') + '` as '.length);
    const end = index + start.length;
    return `${(sql as string).slice(0, index)}delete ${alias} from ${table}${(sql as string).slice(end)}`;
  };
}

export { DeleteOperation };
