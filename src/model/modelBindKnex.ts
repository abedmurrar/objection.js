import { inheritModel } from './inheritModel';
import { staticHiddenProps } from './modelUtils';
import { defineNonEnumerableProperty } from './modelUtils';
import type { Knex } from 'knex';
import type { ModelClass } from './Model';
import type { Relation } from '../relations/Relation';

// The cache of the model classes bound to a knex instance, by the class they
// are bound from. Both kinds have the `get()` and `set()` that it uses.
type BoundModels = Map<ModelClass, ModelClass> | WeakMap<ModelClass, ModelClass>;

// The knex instance (or transaction) with the cache of the model classes bound to it.
type KnexWithCache = Knex & {
  isTransaction?: boolean;
  $$objection?: {
    boundModels: BoundModels;
  };
};

function bindKnex<M extends ModelClass>(modelClass: M, knex: Knex): M {
  const cache = boundModels(knex);
  // By the class itself: two classes with the same name and table, like a
  // `Person` of a test next to the app's, are still different models. Keyed
  // by `uniqueTag()`, the second one got the first one's bound class, with its
  // hooks, validation, mappers and relations.
  let BoundModelClass = cache.get(modelClass) as M | undefined;

  if (BoundModelClass === undefined) {
    BoundModelClass = inheritModel(modelClass);
    copyHiddenProperties(modelClass, BoundModelClass);
    BoundModelClass.knex(knex);

    // Cached before its relations are bound: binding them binds the related
    // model classes, whose relations can lead back to this one.
    cache.set(modelClass, BoundModelClass);
    bindRelations(modelClass, BoundModelClass, knex);
  }

  return BoundModelClass;
}

// The model classes bound to a knex instance (or transaction), by the class they
// are bound from. A knex instance lives as long as the app, so its cache holds
// the classes weakly: classes created while the app runs, like those of tests,
// can still be collected. A transaction ends soon, and its cache with it, so a
// Map does: a WeakMap for each transaction made the garbage collector do 4%
// more work in a transaction that binds a model and inserts a row.
function boundModels(knex: KnexWithCache): BoundModels {
  if (!knex.$$objection) {
    defineNonEnumerableProperty(knex, '$$objection', {
      boundModels: knex.isTransaction === true ? new Map() : new WeakMap(),
    });
  }

  return knex.$$objection!.boundModels;
}

function copyHiddenProperties(modelClass: ModelClass, BoundModelClass: ModelClass): void {
  // Bound classes share the validator of the class they are bound from, which
  // is copied below. Create it first, so that a class bound to a new knex
  // instance, like every transaction, doesn't create and compile a validator
  // of its own.
  if (!Object.hasOwn(modelClass, '$$validator')) {
    modelClass.getValidator();
  }

  // The same for the cache of the table metadata: metadata that the class or
  // one of its bound classes fetches later is found by the others.
  if (!Object.hasOwn(modelClass, '$$tableMetadata')) {
    defineNonEnumerableProperty(modelClass, '$$tableMetadata', new Map());
  }

  for (const prop of staticHiddenProps) {
    // $$relations is bound separately, see `bindRelations()`.
    if (Object.hasOwn(modelClass, prop) && prop !== '$$relations') {
      defineNonEnumerableProperty(
        BoundModelClass,
        prop,
        (modelClass as unknown as Record<string, unknown>)[prop],
      );
    }
  }
}

function bindRelations(modelClass: ModelClass, BoundModelClass: ModelClass, knex: Knex): void {
  const boundRelations: Record<string, Relation> = Object.create(null);

  for (const relationName of modelClass.getRelationNames()) {
    const relation = modelClass.getRelation(relationName);
    const boundRelation = relation.bindKnex(knex);

    boundRelations[relation.name] = boundRelation;
  }

  defineNonEnumerableProperty(BoundModelClass, '$$relations', boundRelations);
}

export { bindKnex };
