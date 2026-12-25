import { QueryBuilderOperation } from './QueryBuilderOperation';
import { patchCompiler } from '../compilerPatches';
import { getDialect, isMySql } from '../../utils/knexUtils';
import type { KnexCompiler } from '../compilerPatches';
import type { KnexBuilder, QueryBuilder } from './types';

// `forceIndex()`, `useIndex()` and `ignoreIndex()`: MySQL and MariaDB index
// hints, written after the table and its alias, like `` from `movies` as `m`
// force index (`idx_year`) ``. knex has no API for them, and a `from(raw(...))`
// drops objection's `` `movies`.* `` select. MySQL takes them in selects and
// updates, not in single-table deletes.
const KEYWORDS: Record<string, string> = {
  forceIndex: 'force index',
  useIndex: 'use index',
  ignoreIndex: 'ignore index',
};

class IndexHintOperation extends QueryBuilderOperation {
  declare indexes: string[];

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    const names = args.length === 1 && Array.isArray(args[0]) ? (args[0] as unknown[]) : args;

    if (names.length === 0 || !names.every((name) => typeof name === 'string' && name !== '')) {
      throw new Error(
        `${this.name}() takes the names of indexes, like ${this.name}('idx_year') or ${this.name}(['idx_a', 'idx_b']).`,
      );
    }

    this.indexes = names as string[];
    return true;
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const name = this.name as string;
    const knex = builder.knex();

    if (!isMySql(knex)) {
      throw new Error(
        `${name}() is a MySQL and MariaDB index hint, and can't be used with ${getDialect(knex)}.`,
      );
    }

    if (!builder.isFind() && !builder.isUpdate()) {
      throw new Error(
        `${name}() works in selects, updates and patches. MySQL takes no index hints in deletes and inserts.`,
      );
    }

    const keyword = KEYWORDS[name];
    const indexes = this.indexes;

    patchCompiler(knexBuilder, (compiler) => hintTable(compiler, keyword, indexes));
    return knexBuilder;
  }

  clone(): this {
    const clone = super.clone();
    clone.indexes = this.indexes;
    return clone;
  }
}

// knex reads the table of a query from the compiler's `tableName` getter, which
// wraps it, with its alias and schema, the first time. The hint goes after it.
function hintTable(compiler: KnexCompiler, keyword: string, indexes: string[]): void {
  const table = tableNameGetter(compiler);
  let hinted: string | null = null;

  Object.defineProperty(compiler, 'tableName', {
    configurable: true,
    get(this: KnexCompiler): string {
      if (hinted === null) {
        // An index name is one identifier, escaped as a whole, with the
        // `wrapIdentifier` of the knex config.
        const client = this.client as unknown as {
          wrapIdentifier(value: string, context: unknown): string;
        };
        const context = (this.builder as { queryContext(): unknown }).queryContext();
        const wrapped = indexes.map((index) => client.wrapIdentifier(index, context)).join(', ');

        hinted = `${table.call(this)} ${keyword} (${wrapped})`;
      }

      return hinted;
    },
  });
}

function tableNameGetter(compiler: object): () => string {
  for (let proto = compiler; proto !== null; proto = Object.getPrototypeOf(proto)) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'tableName');

    if (descriptor?.get) {
      return descriptor.get as () => string;
    }
  }

  throw new Error("knex's query compiler has no tableName getter");
}

export { IndexHintOperation };
