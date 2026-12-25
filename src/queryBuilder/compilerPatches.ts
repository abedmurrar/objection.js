// Changes to how knex compiles one query, for SQL that knex 3.3 writes wrong
// and that its API can't change.
//
// knex compiles a query with `toSQL()`, `client.queryCompiler(builder)` and the
// compiler's `toSQL()`, which calls the compiler's method of each clause. A
// patch replaces such a method on the compiler of this query only. `toSQL()` is
// otherwise the same as knex's. This relies on knex's `queryCompiler()` and on
// the names of the compiler's methods, which the tests of each patch check.

// The compiler of a query, as far as the patches read it.
interface KnexCompiler {
  client: { raw(sql: string, bindings: unknown[]): unknown };
  single: Record<string, unknown>;
  toSQL(method: unknown, tz: unknown): unknown;
  [method: string]: unknown;
}

type CompilerPatch = (compiler: KnexCompiler) => void;

interface PatchableKnexBuilder {
  client: { queryCompiler(builder: unknown): KnexCompiler };
  _method: unknown;
  toSQL(method?: unknown, tz?: unknown): unknown;
}

const patchesOf = new WeakMap<object, CompilerPatch[]>();

function patchCompiler(knexBuilder: object, patch: CompilerPatch): void {
  const patches = patchesOf.get(knexBuilder);

  if (patches !== undefined) {
    patches.push(patch);
    return;
  }

  const list = [patch];
  patchesOf.set(knexBuilder, list);

  (knexBuilder as PatchableKnexBuilder).toSQL = function (
    this: PatchableKnexBuilder,
    method?: unknown,
    tz?: unknown,
  ) {
    const compiler = this.client.queryCompiler(this);

    for (const apply of list) {
      apply(compiler);
    }

    return compiler.toSQL(method || this._method, tz);
  };
}

export { patchCompiler };
export type { KnexCompiler };
