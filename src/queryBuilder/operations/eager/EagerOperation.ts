import { QueryBuilderOperation } from '../QueryBuilderOperation';
import { RelationExpression } from '../../RelationExpression';
import { warnOnce } from '../../../utils/warning';
import type { ModelClass } from '../../../model/Model';
import type { GraphOptions, Modifiers, OperationOptions, QueryBuilder } from '../types';

// A modifier added with `modifyGraph(path, modifier)`.
interface ModifierAtPath {
  path: unknown;
  modifier: unknown;
}

// The `joinOperation` option of one `withGraphJoined()` call, with the
// relations of that call.
interface JoinOperationOfCall {
  expression: RelationExpression;
  joinOperation: string;
}

class EagerOperation extends QueryBuilderOperation {
  declare expression: RelationExpression;
  declare modifiersAtPath: ModifierAtPath[];
  declare graphOptions: GraphOptions;
  // The `joinOperation` options of the `withGraphJoined()` calls. Unlike the
  // other options, each one only applies to the relations of its call.
  declare joinOperations: JoinOperationOfCall[];

  constructor(name: string | null, opt: OperationOptions) {
    super(name, opt);

    this.expression = RelationExpression.create();
    this.modifiersAtPath = [];
    this.graphOptions = this.opt.defaultGraphOptions as GraphOptions;
    this.joinOperations = [];
  }

  buildFinalExpression(modelClass: ModelClass): RelationExpression {
    const expression = this.expression.clone();

    this.modifiersAtPath.forEach((modifier, i) => {
      const modifierName = getModifierName(i);
      const path = RelationExpression.create(modifier.path);

      warnOnUnknownNames(modelClass, expression, path, modelClass.name);

      expression.expressionsAtPath(path).forEach((expr: { node: { $modify: string[] } }) => {
        expr.node.$modify.push(modifierName);
      });
    });

    return expression;
  }

  buildFinalModifiers(builder: QueryBuilder): Modifiers {
    // `modifiers()` returns a clone so we can modify it.
    const modifiers = builder.modifiers();

    this.modifiersAtPath.forEach((modifier, i) => {
      const modifierName = getModifierName(i);

      modifiers[modifierName] = modifier.modifier;
    });

    return modifiers;
  }

  cloneFrom(eagerOp: EagerOperation): void {
    this.expression = eagerOp.expression.clone();
    this.modifiersAtPath = eagerOp.modifiersAtPath.slice();
    this.graphOptions = Object.assign({}, eagerOp.graphOptions);
    this.joinOperations = eagerOp.joinOperations.slice();
  }

  clone(): this {
    const clone = super.clone();
    clone.cloneFrom(this);
    return clone;
  }
}

// `modifyGraph('reveiws', onlyPublic)` changes nothing, so the graph loads the rows that
// the modifier would have left out. A path of the graph that isn't loaded is no mistake,
// as an app can add its modifiers to a graph that comes from a request: only a name that
// is neither in the graph nor a relation of the model gets a warning.
function warnOnUnknownNames(
  modelClass: ModelClass,
  graph: RelationExpression,
  path: RelationExpression,
  rootName: string,
): void {
  for (const name of path.node.$childNames) {
    const child = graph.childExpression(name);
    // The name in the graph can be an alias. In a `*`, the node is the one above it.
    const relationName = (child?.node.$name === name && child.node.$relation) || name;

    if (!modelClass.getRelationNames().includes(relationName)) {
      warnOnce(
        `modifyGraph() of ${rootName} skips a modifier: "${name}" is neither a relation of ` +
          `${modelClass.name} nor an alias in the graph.`,
        'OBJECTION_MODIFY_GRAPH_PATH',
      );
    } else if (child !== null) {
      const { relatedModelClass } = modelClass.getRelation(relationName);
      warnOnUnknownNames(relatedModelClass, child, path.childExpression(name)!, rootName);
    }
  }
}

function getModifierName(index: number): string {
  return `_f${index}_`;
}

export { EagerOperation };
export type { JoinOperationOfCall };
