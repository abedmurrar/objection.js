import { isInternalProp } from '../utils/internalPropUtils';
import { getQueryPropKeys, mergeQueryProps } from './modelQueryProps';
import { isObject, cloneDeep, isFunction } from '../utils/objectUtils';
import { hasModelMarker } from '../utils/markers';
import { getKeyMapper } from '../utils/identifierMapping';
import { readVirtualAttribute } from './unloadedProperties';
import type * as ParseFieldExpressionModule from '../utils/parseFieldExpression';
import type { Model, ModelClass, ModelJson, ToJsonOptions } from './Model';
import type { QueryBuilder } from '../queryBuilder/QueryBuilder';
const EMPTY_ARRAY: string[] = [];

interface ToJsonImplOptions {
  virtuals: boolean | string[];
  shallow: boolean;
  omit: string[] | null;
  pick: Record<string, unknown> | null;
  omitFromJson: string[] | null;
  cloneObjects: boolean;
  // The JSON attributes, if the values are turned into strings right after
  // this, and nothing else can see them before that.
  stringified: string[] | null;
}

function toJson(model: Model, optIn: ToJsonOptions | undefined): ModelJson {
  const modelClass = model.constructor as ModelClass;

  const opt: ToJsonImplOptions = {
    virtuals: getVirtuals(optIn),
    shallow: isShallow(optIn),
    omit: getOmit(optIn, modelClass),
    pick: null,
    omitFromJson: model.$omitFromJson() || null,
    cloneObjects: modelClass.cloneObjectAttributes,
    stringified: null,
  };

  let json = toExternalJsonImpl(model, opt);
  json = model.$formatJson(json);

  return json;
}

function toDatabaseJson(model: Model, builder: QueryBuilder | undefined): ModelJson {
  const modelClass = model.constructor as ModelClass;
  const opt = getDatabaseJsonOptions(model, modelClass);

  let json = toDatabaseJsonImpl(model, opt);
  json = model.$formatDatabaseJson(json);
  json = mergeQueryProps(model, json, opt.omitFromJson, builder);

  // The database rejects a value for a generated column, even the one it
  // computed, and a fetched model carries that value back into its update.
  const generated = modelClass.generatedColumns;

  if (generated) {
    for (let i = 0, l = generated.length; i < l; ++i) {
      delete json[generated[i]];
    }
  }

  return json;
}

function getDatabaseJsonOptions(model: Model, modelClass: ModelClass): ToJsonImplOptions {
  return {
    virtuals: false,
    shallow: true,
    omit: modelClass.getRelationNames(),
    pick: getPick(modelClass),
    omitFromJson: model.$omitFromDatabaseJson() || null,
    cloneObjects: modelClass.cloneObjectAttributes,
    stringified: hasDefaultFormat(model) ? modelClass.getJsonAttributes() : null,
  };
}

// Whether the class of `model` keeps the default `$formatDatabaseJson()`.
function hasDefaultFormat(model: Model): boolean {
  return model.$formatDatabaseJson === model.$objectionModelClass.prototype.$formatDatabaseJson;
}

// Whether `$toDatabaseJson()` gives `model` at least one column, found without
// converting its values, which takes long for a large JSON column. `false` when
// only the conversion can tell: for a `$formatDatabaseJson()` or a column name
// mapper of the user, which can drop columns, and for generated columns.
function surelyHasColumns(model: Model): boolean {
  const modelClass = model.constructor as ModelClass;

  if (
    model.$toDatabaseJson !== model.$objectionModelClass.prototype.$toDatabaseJson ||
    !hasDefaultFormat(model) ||
    modelClass.generatedColumns
  ) {
    return false;
  }

  const mappers = modelClass.getColumnNameMappers();
  const toColumn = mappers ? getKeyMapper(mappers.format) : null;

  if (toColumn === undefined) {
    return false;
  }

  const opt = getDatabaseJsonOptions(model, modelClass);
  const keys = Object.keys(model);

  for (let i = 0, l = keys.length; i < l; ++i) {
    const key = keys[i];

    if (hasJsonValue(key, model[key], opt)) {
      // Assigning a `__proto__` key adds no column.
      return (toColumn === null ? key : toColumn(key)) !== '__proto__';
    }
  }

  const queryPropKeys = getQueryPropKeys(model);

  return (
    queryPropKeys !== null &&
    queryPropKeys.some((key) => opt.omitFromJson === null || !opt.omitFromJson.includes(key))
  );
}

function getVirtuals(opt: ToJsonOptions | undefined): boolean | string[] {
  if (!opt) {
    return true;
  } else if (Array.isArray(opt.virtuals)) {
    return opt.virtuals;
  } else {
    return opt.virtuals !== false;
  }
}

function isShallow(opt: ToJsonOptions | ToJsonImplOptions | undefined): boolean {
  return !!opt && !!opt.shallow;
}

function getOmit(opt: ToJsonOptions | undefined, modelClass: ModelClass): string[] | null {
  return isShallow(opt) ? modelClass.getRelationNames() : null;
}

function getPick(modelClass: ModelClass): Record<string, unknown> | null {
  const jsonSchema = modelClass.getJsonSchema();
  return (jsonSchema && modelClass.pickJsonSchemaProperties && jsonSchema.properties) || null;
}

function toExternalJsonImpl(model: Model, opt: ToJsonImplOptions): ModelJson {
  const json: ModelJson = {};
  const keys = Object.keys(model);
  const vAttr = getVirtualAttributes(model, opt);

  for (let i = 0, l = keys.length; i < l; ++i) {
    const key = keys[i];
    const value = model[key];

    assignJsonValue(json, key, value, opt);
  }

  if (vAttr.length !== 0) {
    assignVirtualAttributes(json, model, vAttr, opt);
  }

  return json;
}

function getVirtualAttributes(model: Model, opt: ToJsonImplOptions): string[] {
  if (Array.isArray(opt.virtuals)) {
    return opt.virtuals;
  } else if (opt.virtuals === true) {
    return (model.constructor as ModelClass).getVirtualAttributes();
  } else {
    return EMPTY_ARRAY;
  }
}

function toDatabaseJsonImpl(model: Model, opt: ToJsonImplOptions): ModelJson {
  const json: ModelJson = {};
  const keys = Object.keys(model);

  for (let i = 0, l = keys.length; i < l; ++i) {
    const key = keys[i];
    const value = model[key];

    assignJsonValue(json, key, value, opt);
  }

  return json;
}

function assignJsonValue(
  json: ModelJson,
  key: string,
  value: unknown,
  opt: ToJsonImplOptions,
): void {
  if (hasJsonValue(key, value, opt)) {
    if (isObject(value) && !isStringifiedAsIs(key, value, opt)) {
      json[key] = toJsonObject(value as object, opt);
    } else {
      json[key] = value;
    }
  }
}

function hasJsonValue(key: string, value: unknown, opt: ToJsonImplOptions): boolean {
  const type = typeof value;

  return (
    type !== 'function' &&
    type !== 'undefined' &&
    !isInternalProp(key) &&
    !shouldOmit(opt, key) &&
    shouldPick(opt, key)
  );
}

// Whether `value` is turned into the string of a JSON column right after this,
// and doesn't need a copy for it: the string of the copy would be the same.
function isStringifiedAsIs(key: string, value: object, opt: ToJsonImplOptions): boolean {
  return opt.stringified !== null && opt.stringified.includes(key) && isPlainJson(value);
}

// Whether `value` is a plain object, or an array whose objects are. The copies
// of others have another string: an `Error` is copied as `{}`, and a model is
// converted with `$toJson()`. Inside a plain object, both are left as they are.
function isPlainJson(value: object): boolean {
  if (Array.isArray(value)) {
    return value.every((item) => !isObject(item) || isPlainJson(item));
  }

  const proto = Object.getPrototypeOf(value);
  return (
    (proto === Object.prototype || proto === null) && !Object.hasOwn(value, Symbol.toStringTag)
  );
}

function shouldOmit(opt: ToJsonImplOptions, key: string): boolean {
  return (
    (opt.omit !== null && opt.omit.includes(key)) ||
    (opt.omitFromJson !== null && opt.omitFromJson.includes(key))
  );
}

// Runs for every key of every model that is converted, so it stays small.
function shouldPick(opt: ToJsonImplOptions, key: string): boolean {
  return opt.pick === null || isPicked(opt.pick, key);
}

function isPicked(pick: Record<string, unknown>, key: string): boolean {
  return Object.hasOwn(pick, key) || (key.includes(':') && isPickedFieldExpression(pick, key));
}

let parseFieldExpressionModule: typeof ParseFieldExpressionModule | undefined;

// Pick field expressions like `'meta:a'` by their json column (dito #204).
// Loaded on first use, as only models with `pickJsonSchemaProperties` get here.
function isPickedFieldExpression(pick: Record<string, unknown>, key: string): boolean {
  parseFieldExpressionModule ??=
    require('../utils/parseFieldExpression') as typeof ParseFieldExpressionModule;

  try {
    return Object.hasOwn(pick, parseFieldExpressionModule.parseFieldExpression(key).column);
  } catch {
    // Not a valid field expression.
    return false;
  }
}

function assignVirtualAttributes(
  json: ModelJson,
  model: Model,
  vAttr: string[],
  opt: ToJsonImplOptions,
): void {
  const isWatched = (model.constructor as ModelClass).warnAboutUnloadedProperties;

  for (let i = 0, l = vAttr.length; i < l; ++i) {
    const key = vAttr[i];
    const value = isWatched
      ? readVirtualAttribute(() => valueOfVirtual(model, key))
      : valueOfVirtual(model, key);

    assignJsonValue(json, key, value, opt);
  }
}

function valueOfVirtual(model: Model, key: string): unknown {
  const value = model[key];
  return isFunction(value) ? (value as (this: Model) => unknown).call(model) : value;
}

function toJsonObject(value: object, opt: ToJsonImplOptions): unknown {
  if (Array.isArray(value)) {
    return toJsonArray(value, opt);
  } else if (hasModelMarker(value)) {
    // No branch for $toDatabaseJson here since there is never a need
    // to have nested models in database rows.
    return (value as Model).$toJson(opt);
  } else if (Buffer.isBuffer(value)) {
    return value;
  } else if (opt.cloneObjects) {
    return cloneDeep(value);
  } else {
    return value;
  }
}

function toJsonArray(value: unknown[], opt: ToJsonImplOptions): unknown[] {
  const ret = new Array(value.length);

  for (let i = 0, l = ret.length; i < l; ++i) {
    const item = value[i];

    if (isObject(item)) {
      ret[i] = toJsonObject(item as object, opt);
    } else {
      ret[i] = item;
    }
  }

  return ret;
}

export { toJson, toDatabaseJson, surelyHasColumns };
