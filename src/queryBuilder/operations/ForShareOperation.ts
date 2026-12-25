import { KnexOperation } from './KnexOperation';
import { patchCompiler } from '../compilerPatches';
import { isMariaDb, isMySql } from '../../utils/knexUtils';
import type { KnexCompiler } from '../compilerPatches';
import type { KnexBuilder, QueryBuilder } from './types';

// `forShare()`. knex 3.3 compiles it to `lock in share mode` on MySQL and
// MariaDB, followed by `skip locked` or `nowait`. MySQL rejects those after
// `lock in share mode`, and takes them only after `for share` (8.0.1+), which
// MariaDB doesn't have. So on MySQL, a shared lock with a wait mode compiles to
// `for share`. Without a wait mode, and on MariaDB, it stays as knex writes it.
class ForShareOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const query = super.onBuildKnex(knexBuilder, builder);
    const knex = builder.knex();

    if (isMySql(knex) && !isMariaDb(knex)) {
      patchCompiler(query, forShareWithWaitMode);
    }

    return query;
  }
}

function forShareWithWaitMode(compiler: KnexCompiler): void {
  const forShare = compiler.forShare as () => string;

  compiler.forShare = function (this: KnexCompiler): string {
    return this.single.waitMode ? 'for share' : forShare.call(this);
  };
}

export { ForShareOperation };
