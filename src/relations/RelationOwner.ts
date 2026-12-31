import { isObject, asArray, uniqBy } from '../utils/objectUtils';
import { hasModelMarker, hasQueryBuilderMarker } from '../utils/markers';
import { isKeyObject, normalizeIds } from '../utils/normalizeIds';
import { valueKey, valuesKey } from '../model/modelValues';
import type { Relation, RelationModel, RelationQueryBuilder } from './Relation';
import type { ReferenceBuilder } from '../queryBuilder/ReferenceBuilder';
import type { RelationProperty } from './RelationProperty';

const Type = {
  Models: 'Models',
  Reference: 'Reference',
  QueryBuilder: 'QueryBuilder',
  Identifiers: 'Identifiers',
} as const;

type OwnerType = (typeof Type)[keyof typeof Type];

class RelationOwner {
  // One or more models, an array of references, a query builder or
  // identifiers. `type` tells which.
  declare owner: unknown;
  declare type: OwnerType;

  constructor(owner: unknown, type = detectType(owner)) {
    this.owner = owner;
    this.type = type;
  }

  static create(owner: unknown): RelationOwner {
    return new RelationOwner(owner);
  }

  // For the results of a query, which are plain rows after `castTo(Object)`. Without
  // the type, they were taken for ids.
  static ofModels(models: RelationModel[]): RelationOwner {
    return new RelationOwner(models, Type.Models);
  }

  static createParentReference(builder: RelationQueryBuilder, relation: Relation): RelationOwner {
    return this.create(relation.ownerProp.refs(findFirstNonPartialAncestorQuery(builder)));
  }

  get isModels(): boolean {
    return this.type === Type.Models;
  }

  get isReference(): boolean {
    return this.type === Type.Reference;
  }

  get isQueryBuilder(): boolean {
    return this.type === Type.QueryBuilder;
  }

  get isIdentifiers(): boolean {
    return this.type === Type.Identifiers;
  }

  get modelArray(): RelationModel[] {
    return asArray(this.owner as RelationModel | RelationModel[]);
  }

  get reference(): ReferenceBuilder[] {
    return this.owner as ReferenceBuilder[];
  }

  get queryBuilder(): RelationQueryBuilder {
    return this.owner;
  }

  get identifiers(): unknown {
    return this.owner;
  }

  buildFindQuery(
    builder: RelationQueryBuilder,
    relation: Relation,
    relatedRefs: ReferenceBuilder[],
  ): RelationQueryBuilder {
    if (this.isReference) {
      relatedRefs.forEach((relatedRef, i) => {
        builder.where(relatedRef, this.reference[i]);
      });
    } else if (this.isModels && relation.ownerProp.size === 1) {
      const values = this._getPropFromModels(relation.ownerProp);

      if (values.length !== 0) {
        builder.whereInComposite(relatedRefs, values);
      } else {
        resolveWithoutOwner(builder);
      }
    } else if (this.isModels || this.isIdentifiers || this.isQueryBuilder) {
      const values = this.getProps(relation);

      if (values) {
        builder.whereInComposite(relatedRefs, values);
      } else {
        resolveWithoutOwner(builder);
      }
    } else {
      resolveWithoutOwner(builder);
    }

    return builder;
  }

  // Returns an array of value arrays (one per owner), or a query builder
  // that selects them.
  getProps(relation: Relation, ownerProp: RelationProperty = relation.ownerProp) {
    if (this.isModels) {
      return this._getPropsFromModels(ownerProp);
    } else if (this.isIdentifiers) {
      return this._getPropsFromIdentifiers(relation, ownerProp);
    } else if (this.isQueryBuilder) {
      return this._getPropsFromQuery(relation, ownerProp);
    }
  }

  getSplitProps(relation: Relation) {
    const { ownerProp } = relation;
    const values = this.getProps(relation, relation.ownerProp);

    if (isQueryBuilder(values)) {
      if (ownerProp.size === 1) {
        return [[values]];
      } else {
        // For composite keys, we need to create a query builder for each
        // key. Each query builder only select that key.
        return [
          Array.from({ length: ownerProp.size }).map((_, i) => {
            return values.clone().clearSelect().select(ownerProp.ref(values, i));
          }),
        ];
      }
    } else {
      return values;
    }
  }

  getNormalizedIdentifiers(ownerProp: RelationProperty) {
    return normalizeIds(this.identifiers, this._getIdentifierProp(ownerProp), {
      arrayOutput: true,
    });
  }

  // The property that the identifiers are values of: the id of the owners. A
  // relation can start from more columns than the id, like `['id', 'tenantId']`.
  // An array is the values of all of them then, as `[1, 2]` could be the owner 1
  // of the tenant 2 or two owners, and must not find the rows of another tenant.
  _getIdentifierProp(ownerProp: RelationProperty): RelationProperty {
    const idProp = ownerProp.modelClass.getIdRelationProperty();
    const startsWithId = idProp.props.every((prop, i) => prop === ownerProp.props[i]);
    const isWholeKey = ownerProp.size === idProp.size || isKeyObject(this.identifiers);

    return startsWithId && isWholeKey ? ownerProp : idProp;
  }

  _getPropsFromModels(ownerProp: RelationProperty): unknown[][] | null {
    const props = this.modelArray.map((owner) => ownerProp.getProps(owner));

    if (!containsNonNull(props)) {
      return null;
    }

    return uniqBy(props, valuesKey);
  }

  // The values of a one-column owner property of the models, each once: what
  // `_getPropsFromModels()` gives, without an array for each owner, and
  // without the nulls that `whereInComposite()` leaves out of the values of
  // one column.
  _getPropFromModels(ownerProp: RelationProperty): unknown[] {
    const models = this.modelArray;
    const values = new Map<string | number, unknown>();

    for (let i = 0, l = models.length; i < l; ++i) {
      const value = ownerProp.getProp(models[i], 0);

      if (value !== null && value !== undefined) {
        values.set(valueKey(value), value);
      }
    }

    return Array.from(values.values());
  }

  _getPropsFromIdentifiers(relation: Relation, ownerProp: RelationProperty) {
    const ids = this.getNormalizedIdentifiers(ownerProp);

    if (this._getIdentifierProp(ownerProp) === ownerProp) {
      return ids;
    } else {
      const query = relation.ownerModelClass.query().internalOptions({ takesSchema: true });

      query.findByIds(ids);
      query.select(ownerProp.refs(query));

      return query;
    }
  }

  _getPropsFromQuery(relation: Relation, ownerProp: RelationProperty): RelationQueryBuilder {
    const query = this.queryBuilder.clone();

    if (isOwnerModelClassQuery(query, relation)) {
      query.clearSelect();
      query.select(ownerProp.refs(query));
    }

    return query;
  }
}

function detectType(owner: unknown): OwnerType {
  if (isModel(owner) || isModelArray(owner)) {
    return Type.Models;
  } else if (isReferenceArray(owner)) {
    return Type.Reference;
  } else if (isQueryBuilder(owner)) {
    return Type.QueryBuilder;
  } else {
    return Type.Identifiers;
  }
}

function isModel(item: unknown): boolean {
  return isObject(item) && hasModelMarker(item);
}

function isModelArray(item: unknown): boolean {
  return Array.isArray(item) && isModel(item[0]);
}

function isReference(item: unknown): boolean {
  return (
    isObject(item) &&
    !!(item as { isObjectionReferenceBuilder?: boolean }).isObjectionReferenceBuilder
  );
}

function isReferenceArray(item: unknown): boolean {
  return Array.isArray(item) && isReference(item[0]);
}

function isQueryBuilder(item: unknown): boolean {
  return (
    isObject(item) &&
    !!(item as { isObjectionQueryBuilder?: boolean }).isObjectionQueryBuilder &&
    hasQueryBuilderMarker(item)
  );
}

function findFirstNonPartialAncestorQuery(builder: RelationQueryBuilder): RelationQueryBuilder {
  builder = builder.parentQuery();
  if (!builder)
    throw Error(
      'query method `for` ommitted outside a subquery, can not figure out relation target',
    );
  while (builder.isPartial()) {
    if (!builder.parentQuery()) {
      break;
    }

    builder = builder.parentQuery();
  }

  return builder;
}

function containsNonNull(arr: unknown[]): boolean {
  for (let i = 0, l = arr.length; i < l; ++i) {
    const val = arr[i];

    if (Array.isArray(val)) {
      if (containsNonNull(val)) {
        return true;
      }
    } else if (val !== null && val !== undefined) {
      return true;
    }
  }

  return false;
}

function isOwnerModelClassQuery(query: RelationQueryBuilder, relation: Relation): boolean {
  return query.modelClass().getTableName() === relation.ownerModelClass.getTableName();
}

// Inserting or relating rows writes the key `prop` of the owner models, like
// `Person.id`, into the related rows, the join rows or the owner query. An
// owner model without it, like a model of an insert that didn't return an id,
// would fail deep in the operation, or write a null key, or update no rows.
function assertOwnerModelsHaveProps(
  owner: RelationOwner,
  relation: Relation,
  verb: string,
  prop: RelationProperty = relation.ownerProp,
): void {
  if (!owner.isModels) {
    return;
  }

  for (const model of owner.modelArray) {
    if (!prop.hasProps(model)) {
      const props = prop.props.map((it) => `${prop.modelClass.name}.${it}`).join(', ');

      throw relation.createError(
        `can't ${verb} related rows: the owner model has no value for ${props}. Insert or fetch the owner first.`,
      );
    }
  }
}

// A database can give a new row an id that it doesn't return, like MySQL for an id that
// a trigger sets. The rows that relate to the new row by its id would get no key.
function assertReturnedId(model: RelationModel, prop: RelationProperty, relation: Relation): void {
  if (prop.hasProps(model)) {
    return;
  }

  const idProps = prop.modelClass.getIdPropertyArray();
  const missing = prop.props.find(
    (name, i) => idProps.includes(name) && prop.getProp(model, i) === undefined,
  );

  if (missing !== undefined) {
    throw relation.createError(
      `can't relate the new row: the database didn't return its ${prop.modelClass.name}.${missing}. Give it a value before the insert, for example in $beforeInsert().`,
    );
  }
}

// Inserting or relating through a has-many or many-to-many relation needs one
// owner: a single model, a single id, or a query that selects the owner.
function assertSingleOwner(
  owner: RelationOwner,
  relation: Relation,
  verb: string,
  relationName: string,
  queryKind: string,
): void {
  const singleModel = owner.isModels && owner.modelArray.length === 1;
  const singleId =
    owner.isIdentifiers && owner.getNormalizedIdentifiers(relation.ownerProp).length === 1;

  if (!singleModel && !singleId && !owner.isQueryBuilder) {
    throw new Error(
      [
        `Can only ${verb} items for one parent at a time in case of ${relationName}.`,
        `Otherwise multiple ${queryKind} queries would need to be created.`,

        `If you need to ${verb} items for multiple parents, simply loop through them.`,
        `That's the most performant way.`,
      ].join(' '),
    );
  }
}

// Without an owner there are no related rows, so the query doesn't run. It
// resolves to what it would return: no rows, or the count of a write.
function resolveWithoutOwner(builder: RelationQueryBuilder): void {
  const isCount = (builder.isUpdate() || builder.isDelete()) && !builder.has(/returning/);
  builder.where(false).resolve(isCount ? 0 : []);
}

export {
  RelationOwner,
  assertSingleOwner,
  assertOwnerModelsHaveProps,
  assertReturnedId,
  isQueryBuilder,
};
