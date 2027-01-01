import { EagerOperation } from './EagerOperation';
import { RelationJoiner } from '../../join/RelationJoiner';
import { waitBeforeQuery } from '../../abortSignal';
import { JoinedStaticHookArguments, hasStaticHook } from '../../StaticHookArguments';
import { checkTableMetadata } from '../../../model/modelTableMetadata';
import { asArray } from '../../../utils/objectUtils';
import type { Model, OperationOptions, QueryBuilder } from '../types';
import type { TableTree } from '../../join/TableTree';
import { warnOnce } from '../../../utils/warning';

class JoinEagerOperation extends EagerOperation {
  declare joiner: RelationJoiner | null;
  // The root models that the joined rows were parsed into.
  declare models: unknown;

  constructor(name: string | null, opt: OperationOptions) {
    super(name, opt);
    this.joiner = null;
    this.models = null;
  }

  onAdd(builder: QueryBuilder): boolean {
    builder.findOptions({ callAfterFindDeeply: true });

    this.joiner = new RelationJoiner({
      modelClass: builder.$$fields.modelClass,
    });

    return true;
  }

  onBefore3(builder: QueryBuilder): unknown {
    // `allowGraph()` rejected the relations, so their columns aren't needed.
    if (builder.$$fields.explicitRejectValue !== null) {
      return undefined;
    }

    const joiner = this.configureJoiner(builder);
    const fetched = waitBeforeQuery(builder, joiner.fetchColumnInfo(builder));

    warnOnSideBySideToMany(joiner.tableTree!, builder.$$fields.modelClass.name);
    return fetched;
  }

  // Also configures the joiner, because a query can be built without being
  // executed, e.g. by `toKnexQuery()`.
  onBuild(builder: QueryBuilder): void {
    this.configureJoiner(builder).build(builder);
  }

  configureJoiner(builder: QueryBuilder) {
    return this.joiner!.setExpression(this.buildFinalExpression(builder.$$fields.modelClass))
      .setModifiers(this.buildFinalModifiers(builder))
      .setOptions(this.graphOptions)
      .setJoinOperations(this.joinOperations);
  }

  // The query selected the columns that its tables had when they were looked up.
  onError(builder: QueryBuilder, error: unknown): never {
    for (const { modelClass } of this.joiner!.tableTree?.nodes ?? []) {
      checkTableMetadata(modelClass, builder, error);
    }

    throw error;
  }

  onRawResult(builder: QueryBuilder, rows: unknown): unknown {
    warnOnSkippedCalls(this.joiner!, builder.$$fields.modelClass.name);
    this.models = this.joiner!.parseResult(builder, rows);
    return this.models;
  }

  // Calls the static `afterFind()` hooks of the joined related model classes
  // with `useAfterFindInGraphs`, from the deepest relation up, after the
  // `$afterFind()` hooks of all models, and assigns the related models that they
  // return, as `withGraphFetched()` does with them (dito #1963).
  // Synchronous unless a joined class uses `afterFind()`, so that the other
  // queries don't pay for a promise.
  onAfter3(builder: QueryBuilder, result: unknown): unknown {
    if (!Array.isArray(this.models) || !this.hasJoinedAfterFindHooks()) {
      return result;
    }

    return this.callJoinedAfterFindHooks(builder, result);
  }

  hasJoinedAfterFindHooks(): boolean {
    const nodes = this.joiner!.tableTree!.nodes;

    // The first node is the root, whose hooks the find query calls.
    for (let i = 1; i < nodes.length; ++i) {
      if (usesAfterFind(nodes[i].modelClass)) {
        return true;
      }
    }

    return false;
  }

  async callJoinedAfterFindHooks(builder: QueryBuilder, result: unknown): Promise<unknown> {
    const [rootNode, ...nodes] = this.joiner!.tableTree!.nodes;

    const modelsByNode = new Map<unknown, Model[]>([[rootNode, this.models as Model[]]]);
    const ownerByModel = new Map<Model, Model>();

    // The nodes are ordered from the root down, so the owners come first.
    for (const node of nodes) {
      const models: Model[] = [];

      for (const owner of modelsByNode.get(node.parentNode)!) {
        for (const model of asArray(owner[node.relationProperty!] as Model | Model[])) {
          if (model) {
            models.push(model);
            ownerByModel.set(model, owner);
          }
        }
      }

      modelsByNode.set(node, models);
    }

    for (const node of nodes.reverse()) {
      const { modelClass, relation } = node;
      const relationProperty = node.relationProperty!;

      if (!usesAfterFind(modelClass)) {
        continue;
      }

      const owners = modelsByNode.get(node.parentNode)!;
      const args = JoinedStaticHookArguments.create({
        builder,
        result: modelsByNode.get(node),
        relation,
        items: owners,
      });
      const related = await modelClass.afterFind(args);

      if (related === undefined) {
        continue;
      }

      const relatedByOwner = new Map<Model, Model[]>(owners.map((owner) => [owner, []]));

      for (const model of asArray(related as Model | Model[])) {
        const relatedOfOwner = relatedByOwner.get(ownerByModel.get(model)!);

        if (!relatedOfOwner) {
          throw new Error(
            `Unable to assign the result of ${modelClass.name}.afterFind() to the relation ` +
              `"${relation!.name}" of ${relation!.ownerModelClass.name}: return the models ` +
              'you got, filtered or reordered.',
          );
        }

        relatedOfOwner.push(model);
      }

      for (const [owner, related] of relatedByOwner) {
        owner[relationProperty] = relation!.isOneToOne() ? related[0] || null : related;
      }
    }

    return result;
  }

  clone(): this {
    const clone = super.clone();
    clone.joiner = this.joiner;
    clone.models = this.models;
    return clone;
  }
}

function usesAfterFind(modelClass: { useAfterFindInGraphs?: boolean }): boolean {
  return !!modelClass.useAfterFindInGraphs && hasStaticHook(modelClass as never, 'afterFind');
}

// Two to-many relations joined side by side multiply the rows: a person with
// 10 pets and 10 movies comes back as 100 rows by `[pets, movies]`, and the
// row count grows with each such relation. A warning, once for each pair of
// paths, says to load them with `withGraphFetched()` or `fetchGraph()`
// instead: a query that has both methods joins all of its relations. Only
// queries that run check it, not the ones that are only built.
function warnOnSideBySideToMany(tableTree: TableTree, modelName: string): void {
  const paths = tableTree.findSideBySideToManyPaths();

  if (paths !== null) {
    const [a, b] = paths;

    warnOnce(
      `withGraphJoined() of ${modelName} joins the to-many relations "${a}" and "${b}" side by ` +
        `side, so the database returns a row for each pair of their related rows: for one ` +
        `${modelName}, 10 of each come back as 100 rows. Use withGraphFetched() for the graph, ` +
        'or load one of them with fetchGraph() on the result, which reads each row once.',
      'OBJECTION_JOINED_TO_MANY',
    );
  }
}

// A modifier of a joined relation that loads relations or adds a `runAfter()`
// works with `withGraphFetched()`, and does only a part of its work here.
function warnOnSkippedCalls({ skippedCalls }: RelationJoiner, modelName: string): void {
  for (const { path, methods } of skippedCalls) {
    const calls = methods.map((method) => `${method}()`).join(', ');

    warnOnce(
      `withGraphJoined() of ${modelName} skips these calls in the modifiers of "${path}": ` +
        `${calls}. It joins the relation and runs no query for it. Use withGraphFetched() for ` +
        'the graph, or name the relations in the expression of withGraphJoined().',
      'OBJECTION_JOINED_MODIFIER',
    );
  }
}

export { JoinEagerOperation };
