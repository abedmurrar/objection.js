import { ObjectionToKnexConvertingOperation } from '../ObjectionToKnexConvertingOperation';
import { getDialect, isMySql, isPostgres, isSqlite } from '../../../utils/knexUtils';
import type { KnexBuilder, QueryBuilder } from '../types';

// `whereJsonPathExists(column, path)`: the rows whose JSON in `column` has a
// value at `path`, a JSON path like `$.address.city` or `$.tags[0]`, even when
// the value is JSON `null`.
//
// - PostgreSQL: `column::jsonb @? path::jsonpath`. The path can also filter,
//   like `$.tags[*] ? (@ == "horror")`. knex has no method for `@?`, and its
//   `?` would be a binding in a raw, so it's written `@\?`.
// - MySQL and MariaDB: `json_contains_path(column, 'one', path)`.
// - SQLite: `json_type(column, path) is not null`.
//
// The path is bound, so it can't change the SQL.
class WhereJsonPathExistsOperation extends ObjectionToKnexConvertingOperation {
  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    if (typeof args[1] !== 'string' || args[1].trim() === '') {
      throw new Error(
        `${this.name as string}() takes a column and a JSON path, like ${this.name as string}('data', '$.address.city').`,
      );
    }

    return super.onAdd(builder, args);
  }

  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const knex = builder.knex();
    const [column, path] = this.getKnexArgs(builder);
    // A column name, or a `ref()` or `raw()`, which knex compiles as a binding.
    const col = typeof column === 'string' ? '??' : '?';
    let sql: string;

    if (isPostgres(knex)) {
      sql = `(${col})::jsonb @\\? ?::jsonpath`;
    } else if (isMySql(knex)) {
      sql = `json_contains_path(${col}, 'one', ?)`;
    } else if (isSqlite(knex)) {
      sql = `json_type(${col}, ?) is not null`;
    } else {
      throw new Error(
        `${this.name as string}() works on PostgreSQL, MySQL, MariaDB and SQLite, not ${getDialect(knex)}.`,
      );
    }

    const bindings = [column, path] as never[];
    return this.opt.bool === 'or'
      ? knexBuilder.orWhereRaw(sql, bindings)
      : knexBuilder.whereRaw(sql, bindings);
  }
}

export { WhereJsonPathExistsOperation };
