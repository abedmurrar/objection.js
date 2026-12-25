import { inheritModel } from './inheritModel';
import { staticHiddenProps } from './modelUtils';
import { defineNonEnumerableProperty } from './modelUtils';
import { shareTableMetadata } from './modelTableMetadata';
import type { Knex } from 'knex';
import type { ModelClass } from './Model';
import type { Relation } from '../relations/Relation';

// The knex instance (or transaction) with the cache of the model classes bound to it.
type KnexWithCache = Knex & {
  $$objection?: {
    boundModels: WeakMap<ModelClass, ModelClass>;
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
    // A transaction reads where it writes, and another database has other
    // replicas, if any.
    defineNonEnumerableProperty(BoundModelClass, '$$replicas', null);

    // Cached before its relations are bound: binding them binds the related
    // model classes, whose relations can lead back to this one.
    cache.set(modelClass, BoundModelClass);
    bindRelations(modelClass, BoundModelClass, knex);
  }

  return BoundModelClass;
}

// The model classes bound to a knex instance (or transaction), by the class they
// are bound from. Held weakly: classes created while the app runs, like those of
// tests, can still be collected.
function boundModels(knex: KnexWithCache): WeakMap<ModelClass, ModelClass> {
  if (!knex.$$objection) {
    defineNonEnumerableProperty(knex, '$$objection', { boundModels: new WeakMap() });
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

  // The cache of the table metadata is shared too, but not copied: see
  // `shareTableMetadata()`.
  shareTableMetadata(BoundModelClass, modelClass);

  for (const prop of staticHiddenProps) {
    // $$relations is bound separately, see `bindRelations()`.
    if (Object.hasOwn(modelClass, prop) && prop !== '$$relations' && prop !== '$$tableMetadata') {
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
