import { KnexOperation } from '../KnexOperation';
import { isMySql, isPostgres, isSqlite } from '../../../utils/knexUtils';
import type { KnexBuilder, QueryBuilder } from '../types';

const IS_NULL = new Set(['=', 'is']);
const IS_NOT_NULL = new Set(['!=', '<>', 'is not']);

// `whereJsonPath(column, path, '=', null)`: the rows that have no value at
// `path`, or JSON `null`. knex writes `= null`, which is never true, where its
// `where(column, null)` writes `is null`.
//
// A JSON `null` that `json_extract()` finds is SQL's null on SQLite, and a
// value on MySQL and MariaDB. `json_type()` names it there.
class WhereJsonPathNullOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const knex = builder.knex();
    const [column, path, operator] = this.getKnexArgs(builder);
    // A column name, or a `ref()` or `raw()`, which knex compiles as a binding.
    const col = typeof column === 'string' ? '??' : '?';
    const isNull = IS_NULL.has(normalize(operator));
    let sql: string;

    if (isMySql(knex)) {
      sql = `coalesce(json_type(json_extract(${col}, ?)), 'NULL') ${isNull ? '=' : '<>'} 'NULL'`;
    } else if (isPostgres(knex)) {
      sql = `jsonb_path_query_first((${col})::jsonb, ?::jsonpath) #>> '{}' is ${isNull ? '' : 'not '}null`;
    } else if (isSqlite(knex)) {
      sql = `json_extract(${col}, ?) is ${isNull ? '' : 'not '}null`;
    } else {
      return super.onBuildKnex(knexBuilder, builder);
    }

    const bindings = [column, path] as never[];
    return this.name === 'orWhereJsonPath'
      ? knexBuilder.orWhereRaw(sql, bindings)
      : knexBuilder.whereRaw(sql, bindings);
  }
}

function normalize(operator: unknown): string {
  return typeof operator === 'string' ? operator.trim().toLowerCase() : '';
}

// The operation of `whereJsonPath()` and its variants.
function whereJsonPathOperation(name: string, args: unknown[]): KnexOperation {
  const [, , operator, value] = args;
  const testsForNull =
    value === null && (IS_NULL.has(normalize(operator)) || IS_NOT_NULL.has(normalize(operator)));

  return testsForNull ? new WhereJsonPathNullOperation(name) : new KnexOperation(name);
}

export { whereJsonPathOperation };
