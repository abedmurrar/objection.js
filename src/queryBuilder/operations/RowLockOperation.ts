import { KnexOperation } from './KnexOperation';
import { patchCompiler } from '../compilerPatches';
import { isMariaDb, isMySql } from '../../utils/knexUtils';
import type { KnexCompiler } from '../compilerPatches';
import type { KnexBuilder, QueryBuilder } from './types';

// `forUpdate()` and `forShare()`. knex 3.3 leaves their tables out on MySQL, which
// takes them since 8.0.1, so they locked the rows of every joined table. It compiles
// `forShare()` to `lock in share mode` there, which takes neither tables nor
// `skip locked` and `nowait`: these need `for share`.
//
// MariaDB has no `for share` and no tables, and gets what knex writes.
class RowLockOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const query = super.onBuildKnex(knexBuilder, builder);

    if (isMySql(query) && !isMariaDb(query)) {
      patchCompiler(query, lockTables);
    }

    return query;
  }
}

function lockTables(compiler: KnexCompiler): void {
  const forShare = compiler.forShare as () => string;

  compiler.forUpdate = () => `for update${tablesOf(compiler)}`;
  compiler.forShare = () => {
    const tables = tablesOf(compiler);
    return tables !== '' || compiler.single.waitMode
      ? `for share${tables}`
      : forShare.call(compiler);
  };
}

function tablesOf(compiler: KnexCompiler): string {
  const tables = ((compiler.single.lockTables as unknown[] | undefined) ?? []).filter(Boolean);
  const formatter = compiler.formatter as { wrap(table: unknown): string };

  return tables.length === 0 ? '' : ` of ${tables.map((it) => formatter.wrap(it)).join(', ')}`;
}

export { RowLockOperation };
