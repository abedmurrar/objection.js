import { isObject, isFunction, omit } from '../utils/objectUtils';
import { defineNonEnumerableProperty } from './modelUtils';
import { isKnexRaw, isKnexQueryBuilder } from '../utils/knexUtils';
import type { Model, ModelClass, ModelJson } from './Model';
import type { QueryBuilder } from '../queryBuilder/QueryBuilder';
import { transformation } from '../queryBuilder/transformations';

const QUERY_PROPS_PROPERTY = '$$queryProps';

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

  if (!json.$isObjectionModel && hasQueryProps(json, keys)) {
    const queryProps: ModelJson = Object.assign({}, oldQueryProps);
    const modelProps: ModelJson = {};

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
      } else {
        modelProps[key] = value;
        delete queryProps[key];
      }
    }

    defineNonEnumerableProperty(model, QUERY_PROPS_PROPERTY, queryProps);

    return modelProps;
  }

  if (oldQueryProps) {
    defineNonEnumerableProperty(model, QUERY_PROPS_PROPERTY, omit(oldQueryProps, keys));
  }

  return json;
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
    defineNonEnumerableProperty(model, QUERY_PROPS_PROPERTY, omit(queryProps, keys));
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
    (value as { isObjectionQueryBuilderBase?: boolean }).isObjectionQueryBuilderBase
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
      json[key] = queryPropToKnexRaw(value, builder);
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
      const queryProp = queryPropToKnexRaw(queryProps[key], builder);
      json[modelClass.propertyNameToColumnName(key)] = queryProp;
    }
  }

  return json;
}

// Converts a query property into a knex `raw` instance.
function queryPropToKnexRaw(queryProp: unknown, builder: QueryBuilder | undefined): unknown {
  if (!queryProp) {
    return queryProp;
  }

  if ((queryProp as { isObjectionQueryBuilderBase?: boolean }).isObjectionQueryBuilderBase) {
    return buildObjectionQueryBuilder(queryProp as QueryBuilder, builder);
  } else if (isKnexRawConvertable(queryProp as object)) {
    return buildKnexRawConvertable(queryProp as KnexRawConvertable, builder);
  } else {
    return queryProp;
  }
}

function buildObjectionQueryBuilder(
  builder: QueryBuilder,
  parentBuilder: QueryBuilder | undefined,
): unknown {
  if (parentBuilder) {
    // Like the subqueries in the arguments of query builder methods, e.g. a
    // subquery of the updated table, which MySQL rejects unless it's wrapped.
    builder = transformation.onConvertQueryBuilderBase(builder, parentBuilder) as QueryBuilder;
  }

  return builder.subqueryOf(parentBuilder).toKnexQuery();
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
