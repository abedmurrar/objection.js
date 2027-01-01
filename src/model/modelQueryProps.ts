import { isObject, isFunction, omit } from '../utils/objectUtils';
import { defineNonEnumerableProperty } from './modelUtils';
import { isKnexRaw, isKnexQueryBuilder, isMySql, isSqlite } from '../utils/knexUtils';
import { hasModelMarker, hasQueryBuilderMarker } from '../utils/markers';
import type { Model, ModelClass, ModelJson } from './Model';
import type { QueryBuilder } from '../queryBuilder/QueryBuilder';
import type { ReferenceBuilder } from '../queryBuilder/ReferenceBuilder';
import { toKnexSubquery } from '../queryBuilder/transformations/toKnexSubquery';

const QUERY_PROPS_PROPERTY = '$$queryProps';

// The keys of the json that query properties were split from, in its order. Only when it has a
// value after one of them: the query properties come last otherwise. See `inWrittenOrder()`.
const writtenKeys = new WeakMap<ModelJson, string[]>();

// Something that converts itself into a knex raw instance, like `raw()`,
// `ref()` and `fn()`.
interface KnexRawConvertable {
  toKnexRaw(builder: QueryBuilder): unknown;
}

// Moves the query properties of `json` into a hidden property of `model` so
// that they can be later merged back to its database json. A key holds either
// a value or a query property, so the keys given in `json` replace the ones
// that the model holds as the other kind (dito #202).
// `oldQueryProps` are the ones that `model` holds, see `getQueryProps()`.
// Returns `json` itself if it has none.
function splitQueryProps(
  model: Model,
  json: ModelJson,
  oldQueryProps: ModelJson | undefined = getQueryProps(model),
): ModelJson {
  const keys = Object.keys(json);

  if (!hasModelMarker(json) && hasQueryProps(json, keys)) {
    const queryProps: ModelJson = Object.assign({}, oldQueryProps);
    const modelProps: ModelJson = {};
    let hasQueryProp = false;
    let hasValueAfter = false;

    for (let i = 0, l = keys.length; i < l; ++i) {
      const key = keys[i];
      const value = json[key];

      if (key === '__proto__') {
        // Assigned, it would become the prototype of `modelProps`, whose
        // inherited values validation reads. See `setFast()`.
        continue;
      }

      if (isQueryProp(value)) {
        queryProps[key] = value;
        delete (model as ModelJson)[key];
        hasQueryProp = true;
      } else {
        modelProps[key] = value;
        delete queryProps[key];
        hasValueAfter = hasQueryProp;
      }
    }

    if (hasValueAfter) {
      writtenKeys.set(queryProps, keys);
    }

    defineNonEnumerableProperty(model, QUERY_PROPS_PROPERTY, queryProps);

    return modelProps;
  }

  if (oldQueryProps) {
    defineNonEnumerableProperty(model, QUERY_PROPS_PROPERTY, omitKeys(oldQueryProps, keys));
  }

  return json;
}

function omitKeys(queryProps: ModelJson, keys: string[]): ModelJson {
  const rest = omit(queryProps, keys) as ModelJson;
  const written = writtenKeys.get(queryProps);

  if (written !== undefined) {
    writtenKeys.set(rest, written);
  }

  return rest;
}

// The query properties that `model` holds, or `undefined`.
function getQueryProps(model: Model): ModelJson | undefined {
  return model[QUERY_PROPS_PROPERTY] as ModelJson | undefined;
}

// Omits the values that parsing and validation add to `json` for the keys that
// `model` holds query properties for, like the defaults of the schema.
function omitQueryProps(model: Model, json: ModelJson): ModelJson {
  const queryProps = model[QUERY_PROPS_PROPERTY] as ModelJson | undefined;
  return queryProps ? (omit(json, Object.keys(queryProps)) as ModelJson) : json;
}

// Removes the query properties of the keys that were given a value since, by an
// assignment, `$set()` or a write that fetched the value from the database, so
// that a later write writes the value instead of running the query property
// again. This happens when the model is passed to a write, not when its
// database json is built, so that the values that its hooks set don't win.
function removeOverriddenQueryProps(model: Model): void {
  const queryProps = model[QUERY_PROPS_PROPERTY] as ModelJson | undefined;

  if (!queryProps) {
    return;
  }

  // The json column of a field expression key like `data:a` overrides it too.
  const keys = Object.keys(queryProps).filter((key) => {
    const colon = key.indexOf(':');
    return (
      (model as ModelJson)[key] !== undefined ||
      (colon !== -1 && (model as ModelJson)[key.slice(0, colon)] !== undefined)
    );
  });

  if (keys.length > 0) {
    defineNonEnumerableProperty(model, QUERY_PROPS_PROPERTY, omitKeys(queryProps, keys));
  }
}

// Removes the values that the hooks of a write set for the keys that `model`
// holds query properties for. The query properties are written instead, so the
// values must not count as given in later writes.
function removeOverriddenValues(model: Model): void {
  const queryProps = model[QUERY_PROPS_PROPERTY] as ModelJson | undefined;

  if (queryProps) {
    for (const key of Object.keys(queryProps)) {
      delete (model as ModelJson)[key];
    }
  }
}

function hasQueryProps(json: ModelJson, keys: string[]): boolean {
  for (let i = 0, l = keys.length; i < l; ++i) {
    if (isQueryProp(json[keys[i]])) {
      return true;
    }
  }

  return false;
}

function isQueryProp(value: unknown): boolean | undefined {
  if (!isObject(value)) {
    return false;
  }

  return (
    isKnexQueryBuilder(value) ||
    isKnexRaw(value) ||
    isKnexRawConvertable(value as object) ||
    hasQueryBuilderMarker(value as object)
  );
}

// Merges and converts `model`'s query properties into `json`.
function mergeQueryProps(
  model: Model,
  json: ModelJson,
  omitProps: string[] | null,
  builder: QueryBuilder | undefined,
): ModelJson {
  json = convertExistingQueryProps(json, builder);
  json = convertAndMergeHiddenQueryProps(model, json, omitProps, builder);

  return json;
}

// Converts the query properties in `json` to knex raw instances.
// `json` may have query properties even though we removed them.
// For example they may have been added in lifecycle hooks.
function convertExistingQueryProps(json: ModelJson, builder: QueryBuilder | undefined): ModelJson {
  const keys = Object.keys(json);

  for (let i = 0, l = keys.length; i < l; ++i) {
    const key = keys[i];
    const value = json[key];

    if (isQueryProp(value)) {
      json[key] = queryPropToKnexRaw(key, value, builder);
    }
  }

  return json;
}

// Converts and merges the query props that were split from the model
// and stored into QUERY_PROPS_PROPERTY.
function convertAndMergeHiddenQueryProps(
  model: Model,
  json: ModelJson,
  omitProps: string[] | null,
  builder: QueryBuilder | undefined,
): ModelJson {
  const queryProps = model[QUERY_PROPS_PROPERTY];

  if (!queryProps) {
    // The model has no query properties.
    return json;
  }

  const modelClass = model.constructor as ModelClass;
  const keys = Object.keys(queryProps);

  for (let i = 0, l = keys.length; i < l; ++i) {
    const key = keys[i];

    if (!omitProps || !omitProps.includes(key)) {
      const queryProp = queryPropToKnexRaw(key, queryProps[key], builder);
      json[modelClass.propertyNameToColumnName(key)] = queryProp;
    }
  }

  const written = writtenKeys.get(queryProps);

  return written !== undefined && builder !== undefined && isMySql(builder.$$fields.knex())
    ? inWrittenOrder(
        json,
        written.map((key) => modelClass.propertyNameToColumnName(key)),
      )
    : json;
}

// MySQL and MariaDB set the columns of an update from left to right, and a value that reads a
// column gets its new value when it has been set by then. So `{ previousScore: ref('score'),
// score: 5 }` has to set `previousScore` first, in the order that the app wrote. The values
// that hooks add come before those.
function inWrittenOrder(json: ModelJson, columns: string[]): ModelJson {
  const written = new Set(columns);
  const ordered: ModelJson = {};

  for (const column of Object.keys(json)) {
    if (!written.has(column)) {
      ordered[column] = json[column];
    }
  }

  for (const column of written) {
    if (Object.hasOwn(json, column)) {
      ordered[column] = json[column];
    }
  }

  return ordered;
}

// Converts the query property of `key` into a knex `raw` instance.
function queryPropToKnexRaw(
  key: string,
  queryProp: unknown,
  builder: QueryBuilder | undefined,
): unknown {
  if (!queryProp) {
    return queryProp;
  }

  if (hasQueryBuilderMarker(queryProp as object)) {
    return buildObjectionQueryBuilder(queryProp as QueryBuilder, builder);
  } else if (isKnexRawConvertable(queryProp as object)) {
    return buildKnexRawConvertable(
      key.indexOf(':') > -1 && isSqliteJsonFieldRef(queryProp, builder)
        ? queryProp.castJson()
        : (queryProp as KnexRawConvertable),
      builder,
    );
  } else {
    return queryProp;
  }
}

// Whether `queryProp` is a `ref()` to a field of a JSON column, on SQLite. It
// gives a SQL value there, which is 1 for `true`, so a write to another field,
// like `patch({ 'data:a': ref('data:b') })`, takes the JSON of the field.
function isSqliteJsonFieldRef(
  queryProp: unknown,
  builder: QueryBuilder | undefined,
): queryProp is ReferenceBuilder {
  const reference = queryProp as ReferenceBuilder;

  return (
    reference.isObjectionReferenceBuilder &&
    reference.cast === null &&
    reference.parsedExpr.access.length > 0 &&
    builder !== undefined &&
    isSqlite(builder.$$fields.knex())
  );
}

function buildObjectionQueryBuilder(
  builder: QueryBuilder,
  parentBuilder: QueryBuilder | undefined,
): unknown {
  // Like the subqueries in the arguments of query builder methods, e.g. a
  // subquery of the updated table, which MySQL rejects unless it's wrapped.
  return parentBuilder ? toKnexSubquery(builder, parentBuilder) : builder.toKnexQuery();
}

function buildKnexRawConvertable(
  convertable: KnexRawConvertable,
  builder: QueryBuilder | undefined,
): unknown {
  if (!builder) {
    throw new Error(
      'toDatabaseJson called without a query builder instance for a model with query properties',
    );
  }

  return convertable.toKnexRaw(builder);
}

function isKnexRawConvertable(queryProp: object): boolean {
  return isFunction((queryProp as Partial<KnexRawConvertable>).toKnexRaw);
}

// The keys of the query properties that were split from `model`, or `null` if
// there are none.
function getQueryPropKeys(model: Model): string[] | null {
  const queryProps = model[QUERY_PROPS_PROPERTY] as ModelJson | undefined;
  return queryProps ? Object.keys(queryProps) : null;
}

export {
  getQueryProps,
  splitQueryProps,
  omitQueryProps,
  removeOverriddenQueryProps,
  removeOverriddenValues,
  mergeQueryProps,
  isQueryProp,
  getQueryPropKeys,
};
