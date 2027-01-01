import type { Model, ModelClass, QueryBuilder } from '../queryBuilder/operations/types';
import type { RelationProperty } from './RelationProperty';

// The key of a relation that a joined table's column of the same name can
// replace in the rows, as `users.id` does here:
//
//   Post.query().joinRelated('user').select('posts.*', 'user.id').withGraphFetched('comments')
//
// The drivers keep the last of two columns with one name, and the relation was
// loaded by it: a post got the comments of another post. The query selects the
// key once more as `alias`, and the relation is loaded by that.
interface ReplacedKey {
  prop: string;
  col: string;
  alias: string;
}

// Whether the index:th column of `relationProp`, a column of the query's own
// table, can have the value of a joined table's column in the rows. Raw SQL with
// the name of the column doesn't count: it can be there to load the relation by.
function isReplaceable(
  builder: QueryBuilder,
  relationProp: RelationProperty,
  index: number,
): boolean {
  if (!builder.$$fields.summary().hasJoinOperation || !relationProp.isColumn(index)) {
    return false;
  }

  const table = builder.tableRefFor(relationProp.modelClass);
  const col = relationProp.cols[index];

  return (
    builder
      .findAllSelections()
      .some((it) =>
        it.column === '*'
          ? it.table !== table
          : it.name === col && !!it.table && it.table !== table,
      ) &&
    // The parts of a union select the same number of columns.
    !builder.has(/^(union|unionAll|intersect|except)$/)
  );
}

// Takes the values of the aliases out of `models`, and sets them as the keys.
// Returns a function that sets what the rows had again.
function useReplacedKeys(
  modelClass: ModelClass,
  models: Model[],
  replacedKeys: ReplacedKey[],
): () => void {
  const restores: (() => void)[] = [];

  for (const { prop, col, alias } of replacedKeys) {
    const aliasProp = modelClass.columnNameToPropertyName(alias);

    for (const model of models) {
      // Models that weren't read by the query don't have it, e.g. of `resolve()`.
      if (!Object.hasOwn(model, aliasProp)) {
        continue;
      }

      const value = model[aliasProp];
      const hadProp = Object.hasOwn(model, prop);
      const ofRow = model[prop];

      delete model[aliasProp];
      // The class can read the column in its own way, e.g. binary ids.
      model[prop] = model.$isObjectionModel
        ? (modelClass.fromDatabaseJson({ [col]: value }) as Model)[prop]
        : value;

      restores.push(() => {
        if (hadProp) {
          model[prop] = ofRow;
        } else {
          delete model[prop];
        }
      });
    }
  }

  return () => {
    for (const restore of restores) {
      restore();
    }
  };
}

export { isReplaceable, useReplacedKeys };
export type { ReplacedKey };
