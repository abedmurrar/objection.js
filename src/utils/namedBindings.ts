import { isPlainObject } from './objectUtils';

// knex's named bindings, `:name:` for a name and `:name` for a value, read the
// same way as knex 3.3 reads them, but turned into `??` and `?` with an array
// of values. knex put the quoted name or the value in with `String.replace()`,
// which reads `$'`, `` $` `` and `$&` in it, so `raw(':col:', { col: "a$'" })`
// lost the closing quote on MySQL and SQLite and the rest of the name became
// SQL (knex #6636). knex's positional bindings don't have that problem.
const NAMED_BINDING = /\\?(:(\w+):(?=::)|:(\w+):(?!:)|:(\w+))/g;

function toPositionalBindings(sql: string, values: Record<string, unknown>): [string, unknown[]] {
  const bindings: unknown[] = [];

  const positionalSql = sql.replace(NAMED_BINDING, (match, p1, p2, p3, p4) => {
    // `\:name` is the text `:name`.
    if (match !== p1) {
      return p1;
    }

    const key = (p2 || p3 || p4) as string;

    if (!Object.hasOwn(values, key)) {
      return match;
    }

    const value = values[key];

    if (value === undefined) {
      throw new Error(`undefined passed as the binding ${match} of raw SQL`);
    }

    bindings.push(value);
    return match.endsWith(':') ? '??' : '?';
  });

  return [positionalSql, bindings];
}

// The arguments of a method like `whereRaw(sql, bindings)`, with named
// bindings turned into positional ones, see `toPositionalBindings()`.
function positionalRawArgs(args: unknown[]): unknown[] {
  if (args.length === 2 && typeof args[0] === 'string' && isPlainObject(args[1])) {
    return toPositionalBindings(args[0], args[1] as Record<string, unknown>);
  }

  return args;
}

export { toPositionalBindings, positionalRawArgs };
