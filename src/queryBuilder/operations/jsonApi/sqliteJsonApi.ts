import { parseFieldExpression } from '../../../utils/parseFieldExpression';
import { asArray, isObject, isPlainObject, isString } from '../../../utils/objectUtils';
import { toMySqlJsonPath } from '../../../utils/mysqlJsonPath';

// The SQLite versions of the `whereJson*` methods. They find the same rows as
// the postgres operators (`@>`, `<@`, `?|`, `?&`) with SQLite's JSON functions:
// `json_type()`, `json_extract()` and `json_each()`.
//
// SQLite has no function like postgres' `@>` or MySQL's `JSON_CONTAINS()`. The
// right hand side of `whereJsonSupersetOf()` and `whereJsonSubsetOf()` is a JSON
// value though, so the test is written from its shape: an object becomes a test
// of each of its keys, an array an `EXISTS` over the items of the field, and a
// scalar a test of the type and the value. A field expression on the right
// throws: the test would need the shape of a value that only the row has.

interface SqlPart {
  sql: string;
  bindings: unknown[];
}

// The arguments of a knex `whereRaw()` call.
type RawArgs = [sql: string, bindings: unknown[]];

// A JSON value in a row: the JSON text `root` and the path of the value in it,
// like `$."a"[0]`. The JSON functions take both, so a value inside an array
// that `json_each()` finds is the same root with the path of the item.
interface JsonNode {
  root: SqlPart;
  path: SqlPart;
  // How many `json_each()` the node is in, for the alias of the next one.
  depth: number;
}

function join(parts: SqlPart[], separator: string): SqlPart {
  return {
    sql: parts.map((part) => part.sql).join(separator),
    bindings: parts.flatMap((part) => part.bindings),
  };
}

function wrap(before: string, part: SqlPart, after: string): SqlPart {
  return { sql: before + part.sql + after, bindings: part.bindings };
}

function fieldNode(expression: string): JsonNode {
  const parsed = parseFieldExpression(expression);

  return {
    root: { sql: '??', bindings: [parsed.columnName] },
    // The path syntax of SQLite is MySQL's: `$."key"[0]`.
    path: { sql: '?', bindings: [toMySqlJsonPath(parsed.access)] },
    depth: 0,
  };
}

function typeOf(node: JsonNode): SqlPart {
  return wrap('json_type(', join([node.root, node.path], ', '), ')');
}

function valueOf(node: JsonNode): SqlPart {
  return wrap('json_extract(', join([node.root, node.path], ', '), ')');
}

// `EXISTS` over the items of the array at `node`, with `test` of an item. The
// alias is the depth, so the tests of inner levels can read the items of outer
// ones, and the same query is always the same SQL.
function someItem(node: JsonNode, test: (item: JsonNode) => SqlPart): SqlPart {
  const depth = node.depth + 1;
  const alias = `objection_json_${depth}`;
  const item = { root: node.root, path: { sql: `${alias}.fullkey`, bindings: [] }, depth };
  const each = wrap('json_each(', join([node.root, node.path], ', '), `) as ${alias}`);

  return join([wrap('exists (select 1 from ', each, ' where '), wrap('', test(item), ')')], '');
}

// `node` is the scalar `value`: the same JSON type and value.
function isScalar(node: JsonNode, value: unknown): SqlPart {
  const type = typeOf(node);

  if (value === null) {
    return wrap('', type, " = 'null'");
  } else if (value === true || value === false) {
    return wrap('', type, ` = '${value}'`);
  }

  const typeTest =
    typeof value === 'number'
      ? " in ('integer', 'real')"
      : typeof value === 'string'
        ? " = 'text'"
        : null;

  if (typeTest === null) {
    throw new Error(`Invalid JSON value: ${String(value)}`);
  }

  const extracted = valueOf(node);

  return {
    sql: `${type.sql}${typeTest} and ${extracted.sql} = ?`,
    bindings: [...type.bindings, ...extracted.bindings, value],
  };
}

// postgres' `node @> value`: an object contains the keys of `value` with values
// that contain theirs, an array contains an item that contains each item of
// `value`, and a scalar is the same scalar.
function contains(node: JsonNode, value: unknown): SqlPart {
  if (Array.isArray(value)) {
    const tests = [wrap('', typeOf(node), " = 'array'")];

    for (const item of value) {
      tests.push(someItem(node, (it) => contains(it, item)));
    }

    return wrap('(', join(tests, ' and '), ')');
  } else if (isPlainObject(value)) {
    const tests = [wrap('', typeOf(node), " = 'object'")];

    for (const key of Object.keys(value)) {
      const path = wrap(
        '(',
        join([node.path, { sql: '?', bindings: [keyPath(key)] }], ' || '),
        ')',
      );
      tests.push(contains({ ...node, path }, (value as Record<string, unknown>)[key]));
    }

    return wrap('(', join(tests, ' and '), ')');
  }

  return wrap('(', isScalar(node, value), ')');
}

// The part of a path for a key, quoted as a JSON string, which SQLite reads
// with its escapes, so the key can have any character.
function keyPath(key: string): string {
  return `.${JSON.stringify(key)}`;
}

function rightValue(name: string, value: unknown): unknown {
  if (isString(value)) {
    throw new Error(
      `${name}() on SQLite takes a JSON value on the right, not the field expression "${value}".`,
    );
  } else if (!isObject(value)) {
    throw new Error('Invalid right hand expression.');
  }

  return value;
}

// postgres' `node <@ value`, from the shape of `value`: an object has only
// keys of `value`, with values contained in theirs, and an array only items
// contained in an item of `value`. At the top, a scalar is also contained in an
// array that has it, as on postgres.
function containedIn(node: JsonNode, value: unknown, top = false): SqlPart {
  if (Array.isArray(value)) {
    const fits = (item: JsonNode) =>
      value.length === 0
        ? { sql: 'false', bindings: [] }
        : wrap(
            '(',
            join(
              value.map((it) => containedIn(item, it)),
              ' or ',
            ),
            ')',
          );
    const array = join(
      [
        wrap('', typeOf(node), " = 'array'"),
        wrap(
          'not ',
          someItem(node, (item) => wrap('not ', fits(item), '')),
          '',
        ),
      ],
      ' and ',
    );
    const scalars = value.filter((it) => !isObject(it));

    if (top && scalars.length > 0) {
      return wrap(
        '((',
        join([array, ...scalars.map((it) => wrap('(', isScalar(node, it), ')'))], ') or ('),
        '))',
      );
    }

    return wrap('(', array, ')');
  } else if (isPlainObject(value)) {
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object);
    // The item's key is one of `keys`, and its value is contained in theirs.
    const fits = (item: JsonNode): SqlPart => {
      if (keys.length === 0) {
        return { sql: 'false', bindings: [] };
      }

      const cases = keys.map((key) => {
        const inner = containedIn(item, object[key]);
        return { sql: ` when ? then ${inner.sql}`, bindings: [key, ...inner.bindings] };
      });

      return join(
        [
          { sql: `(case objection_json_${item.depth}.key`, bindings: [] },
          ...cases,
          { sql: ' else false end)', bindings: [] },
        ],
        '',
      );
    };

    return wrap(
      '(',
      join(
        [
          wrap('', typeOf(node), " = 'object'"),
          wrap(
            'not ',
            someItem(node, (item) => wrap('not ', fits(item), '')),
            '',
          ),
        ],
        ' and ',
      ),
      ')',
    );
  }

  return wrap('(', isScalar(node, value), ')');
}

// `whereJsonSupersetOf` (`@>`) and `whereJsonSubsetOf` (`<@`), with a JSON value
// on the right.
function whereJsonContains(
  name: string,
  fieldExpression: string,
  operator: string | undefined,
  jsonValue: unknown,
  prefix: string | null | undefined,
): RawArgs {
  const node = fieldNode(fieldExpression);
  const value = rightValue(name, jsonValue);
  const condition = operator === '@>' ? contains(node, value) : containedIn(node, value, true);

  return toRawArgs(prefix === 'not' ? wrap('not ', condition, '') : condition);
}

// `whereJsonNotArray` and `whereJsonNotObject`. Like on postgres, NULL is neither
// an array nor an object.
function whereJsonNotContains(fieldExpression: string, compareValue: unknown): RawArgs {
  return toRawArgs(
    wrap('not coalesce(', contains(fieldNode(fieldExpression), compareValue), ', false)'),
  );
}

// `whereJsonHasAny` (`?|`) and `whereJsonHasAll` (`?&`). Like on postgres, the keys
// are looked for in the keys of objects, in the string items of arrays and in
// strings.
function whereJsonHas(
  fieldExpression: string,
  operator: string | undefined,
  keys: string | string[],
): RawArgs {
  const node = fieldNode(fieldExpression);
  const all = operator === '?&';
  const list = asArray(keys);

  for (const key of list) {
    if (!isString(key)) {
      throw new Error('All keys to find must be strings.');
    }
  }

  if (list.length === 0) {
    return toRawArgs(all ? wrap('', typeOf(node), ' is not null') : { sql: 'false', bindings: [] });
  }

  const operatorSql = all ? ' and ' : ' or ';
  const objectCheck = join(
    list.map((key) =>
      wrap(
        'json_type(',
        join(
          [
            node.root,
            wrap('(', join([node.path, { sql: '?', bindings: [keyPath(key)] }], ' || '), ')'),
          ],
          ', ',
        ),
        ') is not null',
      ),
    ),
    operatorSql,
  );
  const arrayCheck = join(
    list.map((key) => someItem(node, (item) => isScalar(item, key))),
    operatorSql,
  );
  const stringCheck = join(
    list.map((key) => {
      const extracted = valueOf(node);
      return { sql: `${extracted.sql} = ?`, bindings: [...extracted.bindings, key] };
    }),
    operatorSql,
  );

  return toRawArgs(
    join(
      [
        wrap('(case ', typeOf(node), " when 'object' then "),
        wrap('(', objectCheck, ") when 'array' then "),
        wrap('(', arrayCheck, ") when 'text' then "),
        wrap('(', stringCheck, ') else false end)'),
      ],
      '',
    ),
  );
}

function toRawArgs(part: SqlPart): RawArgs {
  return [part.sql, part.bindings];
}

export { whereJsonContains, whereJsonNotContains, whereJsonHas };
