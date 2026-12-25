import { KnexOperation } from './KnexOperation';
import { patchCompiler } from '../compilerPatches';
import type { KnexCompiler } from '../compilerPatches';
import type { KnexBuilder, QueryBuilder } from './types';

// `hintComment()`. knex 3.3 writes the optimizer hints only in selects,
// `select /*+ NO_ICP(movies) */ ...`, and drops them from updates, deletes and
// inserts (knex#6640), where MySQL also reads them right after the first
// keyword: `update /*+ ... */ movies set ...`. A write with hints gets them
// there.
class HintCommentOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const query = super.onBuildKnex(knexBuilder, builder);

    if (!builder.isFind()) {
      patchCompiler(query, hintsInWrites);
    }

    return query;
  }
}

// The statements that knex compiles without the hints, by the compiler's method.
const WRITE_METHODS = ['update', 'del', 'insert'];

// The first keyword of a statement, after knex's `/* comments */`, which can't
// contain `*/`.
const FIRST_KEYWORD = /^((?:\/\*(?:[^*]|\*(?!\/))*\*\/\s*)*)(update|delete|insert)\s/i;

const patched = new WeakSet<KnexCompiler>();

function hintsInWrites(compiler: KnexCompiler): void {
  // Each `hintComment()` of the query adds this patch, and knex reads all the
  // hints at once.
  if (patched.has(compiler)) {
    return;
  }

  patched.add(compiler);

  for (const method of WRITE_METHODS) {
    const original = compiler[method] as (this: KnexCompiler) => unknown;

    compiler[method] = function (this: KnexCompiler): unknown {
      const result = original.call(this);
      const hints = (this._hintComments as () => string)();

      return hints === '' ? result : withHints(result, hints);
    };
  }
}

// A compiled statement is a string, an object with `sql`, or a list of them.
function withHints(compiled: unknown, hints: string): unknown {
  if (typeof compiled === 'string') {
    return compiled === '' ? compiled : addHints(compiled, hints);
  } else if (Array.isArray(compiled)) {
    return compiled.map((item) => withHints(item, hints));
  } else if (compiled !== null && typeof compiled === 'object' && 'sql' in compiled) {
    const statement = compiled as { sql: string };
    return { ...statement, sql: addHints(statement.sql, hints) };
  }

  return compiled;
}

function addHints(sql: string, hints: string): string {
  const match = FIRST_KEYWORD.exec(sql);

  if (match === null) {
    throw new Error(
      `hintComment() can't place its hints in this statement, which doesn't start with update, delete or insert: ${sql.slice(0, 40)}`,
    );
  }

  const end = match[0].length;
  return `${sql.slice(0, end)}${hints}${sql.slice(end)}`;
}

export { HintCommentOperation };
