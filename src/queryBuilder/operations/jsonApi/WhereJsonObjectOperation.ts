import * as sqliteJsonApi from './sqliteJsonApi';
import { getDialect } from '../../../utils/knexUtils';
import { KnexOperation } from '../KnexOperation';
import type { KnexBuilder, QueryBuilder } from '../types';

// knex's `whereJsonObject()`, with its `or`, `and` and `not` forms. On SQLite,
// knex compares the JSON as text, so the JSON is compared by value there
// instead, as postgres does. The other databases get knex's SQL.
class WhereJsonObjectOperation extends KnexOperation {
  onBuildKnex(knexBuilder: KnexBuilder, builder: QueryBuilder): KnexBuilder {
    const dialect = getDialect(builder.$$fields.knex());

    if (dialect === 'sqlite3' || dialect === 'better-sqlite3') {
      const name = this.name as string;
      const [column, value] = this.getKnexArgs(builder);
      const raw = sqliteJsonApi.whereJsonEquals(column, value, name.includes('Not'));

      if (raw !== null) {
        return name.startsWith('or')
          ? knexBuilder.orWhereRaw(raw[0], raw[1] as never[])
          : knexBuilder.whereRaw(raw[0], raw[1] as never[]);
      }
    }

    return super.onBuildKnex(knexBuilder, builder);
  }
}

export { WhereJsonObjectOperation };
