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

const PATCHES = Symbol('compilerPatches');

// knex's `clone()` copies `_single`, so a copy of the query has the patches too.
interface PatchedBuilder {
  client: KnexClient;
  _single: { [PATCHES]?: readonly CompilerPatch[] };
}

const patchingMethods = new WeakSet<QueryCompilerMethod>();
const patchedCompilers = new WeakSet<KnexCompiler>();

function patchCompiler(knexBuilder: object, patch: CompilerPatch): void {
  const { client, _single: single } = knexBuilder as PatchedBuilder;

  // Not `push()`, as a copy of the query has the same array.
  single[PATCHES] = [...(single[PATCHES] ?? []), patch];
  applyPatchesOf(client);
}

// knex doesn't call the `toSQL()` of a subquery, only the `queryCompiler()` of its client.
// The method is replaced in the class of the client, from which knex makes the one of each
// transaction: `transacting()` gives a query another client.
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
    const patches = (builder as Partial<PatchedBuilder>)._single?.[PATCHES];

    if (patches !== undefined && !patchedCompilers.has(compiler)) {
      patchedCompilers.add(compiler);

      for (const apply of patches) {
        apply(compiler);
      }
    }

    return compiler;
  };

  let owner = client;

  while (!Object.hasOwn(owner, 'queryCompiler')) {
    owner = Object.getPrototypeOf(owner) as KnexClient;
  }

  patchingMethods.add(patchingMethod);
  owner.queryCompiler = patchingMethod;
}

export { patchCompiler };
export type { KnexCompiler };
