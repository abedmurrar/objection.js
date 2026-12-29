// Changes to how knex compiles one query, for SQL that knex 3.3 writes wrong
// and that its API can't change.
//
// knex compiles a query, and each subquery in it, with the compiler that
// `client.queryCompiler(builder)` returns, which calls the compiler's method of each
// clause. A patch replaces such a method on the compiler of its query only. This relies
// on knex's `queryCompiler()` and on the names of the compiler's methods, which the
// tests of each patch check.

// The compiler of a query, as far as the patches read it.
interface KnexCompiler {
  client: { raw(sql: string, bindings: unknown[]): unknown };
  single: Record<string, unknown>;
  [method: string]: unknown;
}

type CompilerPatch = (compiler: KnexCompiler) => void;

type QueryCompilerMethod = (this: unknown, builder: object, ...args: unknown[]) => KnexCompiler;

interface KnexClient {
  queryCompiler: QueryCompilerMethod;
}

const patchesOf = new WeakMap<object, CompilerPatch[]>();
const patchingMethods = new WeakSet<QueryCompilerMethod>();
const patchedCompilers = new WeakSet<KnexCompiler>();

function patchCompiler(knexBuilder: object, patch: CompilerPatch): void {
  const patches = patchesOf.get(knexBuilder);

  if (patches !== undefined) {
    patches.push(patch);
    return;
  }

  patchesOf.set(knexBuilder, [patch]);
  applyPatchesOf((knexBuilder as { client: KnexClient }).client);
}

// Each knex instance and each transaction has a client of its own. knex doesn't call the
// `toSQL()` of a subquery, only the `queryCompiler()` of its client.
//
// Other code can wrap that method too, like a tool that traces queries. Then it's wrapped
// here once more, but a compiler still gets its patches once.
function applyPatchesOf(client: KnexClient): void {
  const { queryCompiler } = client;

  if (patchingMethods.has(queryCompiler)) {
    return;
  }

  const patchingMethod: QueryCompilerMethod = function (builder, ...args) {
    const compiler = queryCompiler.call(this, builder, ...args);
    const patches = patchesOf.get(builder);

    if (patches !== undefined && !patchedCompilers.has(compiler)) {
      patchedCompilers.add(compiler);

      for (const apply of patches) {
        apply(compiler);
      }
    }

    return compiler;
  };

  patchingMethods.add(patchingMethod);
  client.queryCompiler = patchingMethod;
}

export { patchCompiler };
export type { KnexCompiler };
