// SQL comment tags: `sqlTags()` and `withSqlTags()` add key-value pairs to the
// SQL of the queries, in the sqlcommenter format, like
// `select ... /*action='list',route='%2Fmovies'*/`, so that a database's slow
// query log or a monitoring tool shows which request ran a query.
// https://google.github.io/sqlcommenter/spec/
//
// The comment is added when the query runs, to the SQL that knex compiled,
// after the SQL cache, so it doesn't change the shapes that the cache keys.

import { AsyncLocalStorage } from 'node:async_hooks';
import type { KnexLike } from './QueryBuilderOperationSupport';

type SqlTags = Readonly<Record<string, string>>;

interface TaggedBuilder {
  $$fields: { context: { sqlTags: SqlTags | null } };
}

// The tags of `withSqlTags()`. Created by its first call, so that the queries
// of an app that doesn't use it don't look for them.
let storage: AsyncLocalStorage<SqlTags> | null = null;

// The comment of each tags object. A request's queries share its object.
const comments = new WeakMap<SqlTags, string>();

// Checks the tags of `sqlTags()` or `withSqlTags()`, and returns them with
// their values as strings, without the null and undefined ones.
function checkSqlTags(tags: unknown, method: string): Record<string, string> {
  if (tags === null || typeof tags !== 'object' || Array.isArray(tags)) {
    throw new TypeError(`${method} expects an object of tags`);
  }

  const checked: Record<string, string> = {};

  for (const key of Object.keys(tags)) {
    const value = (tags as Record<string, unknown>)[key];

    if (value === null || value === undefined) {
      continue;
    }

    if (
      typeof value !== 'string' &&
      typeof value !== 'number' &&
      typeof value !== 'boolean' &&
      typeof value !== 'bigint'
    ) {
      throw new TypeError(
        `${method} expects a string, a number or a boolean for the tag ${key}, got ${typeof value}`,
      );
    }

    checked[key] = String(value);
  }

  return checked;
}

function mergeSqlTags(tags: SqlTags | null, more: Record<string, string>): SqlTags {
  return Object.freeze(tags === null ? more : { ...tags, ...more });
}

// Runs `fn` with the tags added to every query that it runs, also in the
// promises and callbacks that it starts. Tags of a `withSqlTags()` around it
// stay, unless these have the same keys.
function withSqlTags<T>(tags: Record<string, unknown>, fn: () => T): T {
  const checked = checkSqlTags(tags, 'withSqlTags()');

  if (typeof fn !== 'function') {
    throw new TypeError('withSqlTags() expects a function to run');
  }

  if (storage === null) {
    storage = new AsyncLocalStorage();
  }

  return storage.run(mergeSqlTags(storage.getStore() ?? null, checked), () => {
    const result = fn();

    // A query runs when it's awaited, which for a query that `fn` returns is
    // after `run()`, without the tags. It's started here.
    return isQuery(result) ? (result.execute() as T) : result;
  });
}

function isQuery(value: unknown): value is { execute(): unknown } {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value as { isObjectionQueryBuilderBase?: boolean }).isObjectionQueryBuilderBase === true &&
    typeof (value as { execute?: unknown }).execute === 'function'
  );
}

// The tags of the queries of `builder`: those of `withSqlTags()` and those of
// `sqlTags()`, which win.
function sqlTagsOf(builder: TaggedBuilder): SqlTags | null {
  const own = builder.$$fields.context.sqlTags;
  const outer = storage === null ? undefined : storage.getStore();

  if (outer === undefined) {
    return own;
  }

  return own === null ? outer : { ...outer, ...own };
}

// Percent-encodes everything but letters, digits and `-_.~`. Leaves no `/`, so
// a tag can't end the comment, no `!` or `+`, so the comment can't become one
// that MySQL runs (`/*!`, `/*M!`) or an optimizer hint (`/*+`), no `?`, which
// drivers would take for a placeholder, and no quote.
function encode(text: string): string {
  return encodeURIComponent(text).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function commentOf(tags: SqlTags): string {
  let comment = comments.get(tags);

  if (comment === undefined) {
    const pairs = Object.keys(tags)
      .sort()
      .map((key) => `${encode(key)}='${encode(tags[key])}'`);

    comment = pairs.length === 0 ? '' : ` /*${pairs.join(',')}*/`;
    comments.set(tags, comment);
  }

  return comment;
}

interface CompiledSql {
  sql: string;
}

function appendComment(compiled: CompiledSql, comment: string): void {
  // knex compiles some queries, like an insert of no rows, to no SQL, and
  // doesn't run them.
  if (typeof compiled.sql !== 'string' || compiled.sql.length === 0) {
    return;
  }

  // knex's `toNative()` reads the SQL when called, so it has the comment too.
  compiled.sql += comment;
}

// Adds the comment of the tags of `builder` to the SQL that knex runs for
// `knexQuery`.
function tagKnexQuery(builder: TaggedBuilder, knexQuery: KnexLike): void {
  const tags = sqlTagsOf(builder);

  if (tags === null) {
    return;
  }

  const comment = commentOf(tags);

  if (comment === '') {
    return;
  }

  const query = knexQuery as { toSQL(...args: unknown[]): CompiledSql | CompiledSql[] };
  const toSQL = query.toSQL;

  // knex's runner compiles the query with `toSQL()`, as the SQL cache relies
  // on too. Each call compiles a new object.
  query.toSQL = function (this: unknown, ...args: unknown[]) {
    const compiled = toSQL.apply(this, args);

    if (Array.isArray(compiled)) {
      for (const statement of compiled) {
        appendComment(statement, comment);
      }
    } else {
      appendComment(compiled, comment);
    }

    return compiled;
  };
}

export { checkSqlTags, mergeSqlTags, withSqlTags, tagKnexQuery, isQuery };
export type { SqlTags };
