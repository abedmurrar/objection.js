import { DelegateOperation } from './DelegateOperation';
import { InsertOperation } from './InsertOperation';
import { GraphUpsert } from '../graph/GraphUpsert';
import { renewModels } from './writeInput';
import type { KnexBuilder, Model, OperationOptions, QueryBuilder, Relation } from './types';

// The insert operation this delegates to. `RelationInsertOperation`s have a
// `relation`, and `HasManyInsertOperation`s `readOwnerKey()`.
type InsertDelegate = InsertOperation & {
  relation?: Relation;
  readOwnerKey?(builder: QueryBuilder): Promise<void> | undefined;
};

class InsertGraphOperation extends DelegateOperation {
  declare delegate: InsertDelegate;
  declare upsertOptions: Record<string, unknown>;
  declare upsert: GraphUpsert | null;

  constructor(name: string | null, opt: OperationOptions | null = null) {
    super(name, opt as OperationOptions);

    if (!this.delegate.is(InsertOperation)) {
      throw new Error('Invalid delegate');
    }

    Object.assign(this.delegate.modelOptions, GraphUpsert.modelOptions);
    this.upsertOptions = opt!.opt || {};
    this.upsert = null;
  }

  get models(): Model[] {
    return this.delegate.models;
  }

  get isArray(): boolean {
    return this.delegate.isArray;
  }

  get relation(): Relation | undefined {
    return this.delegate.relation;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    const retVal = super.onAdd(builder, args);

    this.createUpsert(builder);

    // We resolve this query here and will not execute it. This is because the root
    // value may depend on other models in the graph and cannot be inserted first.
    builder.resolve([]);

    return retVal;
  }

  createUpsert(builder: QueryBuilder): void {
    this.upsert = new GraphUpsert({
      objects: this.models,
      rootModelClass: builder.$$fields.modelClass,

      // `GraphOptions` adds the options of an insert-only graph.
      upsertOptions: this.upsertOptions,
      insertOnly: true,
    });
  }

  onBefore1(builder: QueryBuilder, result: unknown): unknown {
    assertNoConflictHandling(builder, 'insertGraph');

    const { models } = this;
    renewModels(this.delegate, builder);

    if (this.models !== models) {
      this.createUpsert(builder);
    }

    const reading = this.delegate.readOwnerKey?.(builder);
    return reading ? reading.then(() => result) : result;
  }

  onBefore2(builder: QueryBuilder, result: unknown): unknown {
    // We override this with empty implementation so that the $beforeInsert()
    // hooks are not called twice for the root models.

    if (this.relation) {
      // We still need to call the relation before insert hook if the the
      // delegate operation is a RelationInsertOperation.
      return this.relation.executeBeforeInsert(this.models, builder.context(), result);
    } else {
      return result;
    }
  }

  onBefore3(_: QueryBuilder, result: unknown): unknown {
    // Do nothing.
    return result;
  }

  onBuild(): void {
    // Do nothing.
  }

  onBuildKnex(knexBuilder: KnexBuilder): KnexBuilder {
    // Do nothing.
    return knexBuilder;
  }

  // We overrode all other hooks but this one and do all the work in here.
  // This is a bit hacky.
  async onAfter1(builder: QueryBuilder, ...restArgs: [result: unknown]): Promise<unknown> {
    await this.upsert!.run(builder);
    return await super.onAfter1(builder, ...restArgs);
  }

  onAfter2(): unknown {
    // We override this with empty implementation so that the $afterInsert() hooks
    // are not called twice for the root models.
    return this.isArray ? this.models : this.models[0] || null;
  }

  clone(): this {
    const clone = super.clone();
    clone.upsert = this.upsert;
    return clone;
  }
}

// The graph's inserts are separate queries, which `onConflict()`, `ignore()`
// and `merge()` of the graph query don't reach, so they would be silently
// ignored (#2156).
function assertNoConflictHandling(builder: QueryBuilder, method: string): void {
  if (builder.has(/^(onConflict|ignore|merge)$/)) {
    throw new Error(
      `${method}() can't be used with onConflict(), ignore() or merge(): the inserts of the graph don't use them. Insert the rows with insert().onConflict() instead.`,
    );
  }
}

export { InsertGraphOperation, assertNoConflictHandling };
