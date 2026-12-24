import { isInternalProp } from '../utils/internalPropUtils';
import { getQueryProps, splitQueryProps, omitQueryProps, isQueryProp } from './modelQueryProps';
import { isFunction, isString, isPlainObject } from '../utils/objectUtils';
import { isKnexQueryBuilder, isKnexRaw } from '../utils/knexUtils';
import { parseRelationsIntoModelInstances } from './modelParseRelations';
import type { Model, ModelClass, ModelJson, ModelOptions } from './Model';
import type { Relation } from '../relations/Relation';

function setJson<M extends Model>(model: M, json: ModelJson, options: ModelOptions): M {
  json = json || {};
  options = options || {};

  if (!isPropertyObject(json)) {
    throw new Error(notPropertyObjectMessage(model, json));
  }

  // json can contain "query properties" like `raw` instances, query builders etc.
  // We take them out of `json` and store them to a hidden property $$queryProps
  // in the model instance for later use.
  // The query properties are read once: a new json object means that `json`
  // had some.
  const oldQueryProps = getQueryProps(model);
  const splitJson = splitQueryProps(model, json, oldQueryProps);
  const hasQueryProps = splitJson !== json || oldQueryProps !== undefined;

  json = model.$parseJson(splitJson, options);
  json = model.$validate(json, options);

  if (hasQueryProps) {
    json = omitQueryProps(model, json);
  }

  model.$set(json);

  if (!options.skipParseRelations) {
    parseRelationsIntoModelInstances(model, json, options);
  }

  return model;
}

function setDatabaseJson<M extends Model>(model: M, json: ModelJson): M {
  json = model.$parseDatabaseJson(json);

  if (json) {
    const keys = Object.keys(json);

    for (let i = 0, l = keys.length; i < l; ++i) {
      const key = keys[i];

      // Assigning `__proto__` would replace the model's prototype. See `setFast()`.
      if (key !== '__proto__') {
        (model as Model)[key] = json[key];
      }
    }
  }

  return model;
}

function setFast<M extends Model>(model: M, obj: ModelJson | null | undefined): M {
  if (obj) {
    // Don't try to set read-only properties. They can easily get here
    // through `fromJson` when parsing an object that was previously
    // serialized from a model instance.
    const readOnlyAttr = (model.constructor as ModelClass).getReadOnlyAttributes();
    const keys = Object.keys(obj);

    for (let i = 0, l = keys.length; i < l; ++i) {
      const key = keys[i];
      const value: unknown = obj[key];

      // JSON.parse() makes `__proto__` an own key, and assigning it would replace
      // the model's prototype, so `fromJson()` of a request body could turn the
      // model into an object of the sender's choosing. It's skipped.
      if (
        (value !== undefined || isPlainObject(obj)) &&
        key !== '__proto__' &&
        !isInternalProp(key) &&
        !isFunction(value) &&
        !readOnlyAttr.includes(key)
      ) {
        (model as Model)[key] = value;
      }
    }
  }

  return model;
}

function setRelated<M extends Model>(
  model: M,
  relation: Relation | string,
  models: Model | Model[] | null | undefined,
): M {
  relation = ensureRelation(model, relation);

  if (relation.isOneToOne()) {
    if (Array.isArray(models)) {
      if (models.length === 0) {
        (model as Model)[relation.name] = null;
      } else {
        (model as Model)[relation.name] = models[0] || null;
      }
    } else {
      (model as Model)[relation.name] = models || null;
    }
  } else {
    if (!models) {
      (model as Model)[relation.name] = [];
    } else if (Array.isArray(models)) {
      (model as Model)[relation.name] = models;
    } else {
      (model as Model)[relation.name] = [models];
    }
  }

  return model;
}

function appendRelated<M extends Model>(
  model: M,
  relation: Relation | string,
  models: Model | Model[] | null | undefined,
): M {
  relation = ensureRelation(model, relation);

  if (!(model as Model)[relation.name] || relation.isOneToOne()) {
    return model.$setRelated(relation, models);
  } else {
    if (Array.isArray(models)) {
      models.forEach((it) => ((model as Model)[relation.name] as Model[]).push(it));
    } else if (models) {
      ((model as Model)[relation.name] as Model[]).push(models);
    }
  }

  return model;
}

function ensureRelation(model: Model, relation: Relation | string): Relation {
  if (isString(relation)) {
    return (model.constructor as ModelClass).getRelation(relation as string);
  } else {
    return relation as Relation;
  }
}

// Whether `json` is an object of properties: a plain object, a model, or an
// instance of another class, but no query builder, `raw()`, `ref()`, `val()` or
// `fn()`. Those are query properties: they can be the values of properties,
// not the whole object. Passed as the whole object, an objection builder or a
// `raw()` had its private fields written as columns.
// A plain object returns after reading its prototype, without the
// `toString()` check that ran for every object before: with that check first,
// validating 1000 models ran 1.1% more instructions.
function isPropertyObject(json: unknown): boolean {
  const proto = Object.getPrototypeOf(json);

  if (proto === Object.prototype || proto === null) {
    return true;
  }

  return Object.prototype.toString.call(json) === '[object Object]' && !isQueryProp(json);
}

function notPropertyObjectMessage(model: Model, json: unknown): string {
  const modelClass = model.constructor as ModelClass;
  const name = modelClass.name || 'Model';
  const methods =
    '`insert()`, `patch()`, `update()`, the graph methods and `fromJson()` take objects of properties';

  if ((json as { isObjectionQueryBuilderBase?: boolean } | null)?.isObjectionQueryBuilderBase) {
    return `${name}: ${methods}, not a query builder. ${insertSelectHint()}`;
  } else if (isKnexQueryBuilder(json)) {
    return `${name}: ${methods}, not a knex query builder. ${insertSelectHint()}`;
  } else if (isFunction(json)) {
    return `${name}: ${methods}, not a function. ${insertSelectHint()}`;
  } else if (isQueryProp(json) || isKnexRaw(json)) {
    return (
      `${name}: ${methods}, not a \`raw()\`, \`ref()\`, \`val()\` or \`fn()\`, which can only be the value of a property. ` +
      insertSelectHint()
    );
  } else {
    return `${name}: ${methods}, but got ${describeValue(json)}.`;
  }
}

function insertSelectHint(): string {
  return 'To insert the rows of a query (INSERT ... SELECT), use `insertSelect(columns, query)`.';
}

function describeValue(value: unknown): string {
  if (Array.isArray(value)) {
    return 'an array';
  } else if (isString(value)) {
    return 'a string';
  } else if (typeof value === 'object') {
    return `an instance of ${Object.prototype.toString.call(value).slice(8, -1)}`;
  } else {
    return `a ${typeof value}`;
  }
}

export { setFast, setJson, setDatabaseJson, setRelated, appendRelated };
