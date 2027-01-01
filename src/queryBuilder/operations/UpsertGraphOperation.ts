import { QueryBuilderOperation } from './QueryBuilderOperation';
import { GraphUpsert } from '../graph/GraphUpsert';
import { RelationFindOperation } from '../../relations/RelationFindOperation';
import { assertNoConflictHandling } from './InsertGraphOperation';
import { createWriteInput, renewModels } from './writeInput';
import type { WriteInput } from './writeInput';
import type { Model, OperationOptions, QueryBuilder } from './types';

class UpsertGraphOperation extends QueryBuilderOperation {
  declare upsertOptions: Record<string, unknown>;
  declare upsert: GraphUpsert | null;
  declare input: WriteInput | null;

  constructor(name: string | null, opt: OperationOptions) {
    super(
      name,
      Object.assign({}, opt, {
        upsertOptions: {},
      }),
    );

    this.upsertOptions = opt.upsertOptions || {};
    this.upsert = null;
    this.input = null;
  }

  get models(): Model[] {
    return this.upsert!.objects;
  }

  get isArray(): boolean {
    return this.upsert!.isArray;
  }

  onAdd(builder: QueryBuilder, args: unknown[]): boolean {
    const [objects] = args;

    this.input = createWriteInput(args);
    this.upsert = new GraphUpsert({
      objects,
      rootModelClass: builder.$$fields.modelClass,
      upsertOptions: this.upsertOptions,
    });

    // Never execute this builder.
    builder.resolve([]);

    return true;
  }

  // Checks the calls of the user before the `onBuild()` hooks run, which may
  // add filters to every query of a model, like those of soft deletes.
  onBefore1(builder: QueryBuilder, result: unknown): unknown {
    assertNoConflictHandling(builder, 'upsertGraph');

    if (hasOtherSqlModifyingQueryBuilderCalls(builder)) {
      throw new Error(
        'upsertGraph query should contain no other query builder calls like `findById`, `where` or `$relatedQuery` that would affect the SQL. They have no effect.',
      );
    }

    renewModels(this, builder);
    return result;
  }

  onAfter1(builder: QueryBuilder): unknown {
    return this.upsert!.run(builder);
  }

  clone(): this {
    const clone = super.clone();
    clone.upsert = this.upsert;
    clone.input = this.input;
    return clone;
  }
}

// `findById()` and `findByIds()` add their where clauses when the query is built.
function hasOtherSqlModifyingQueryBuilderCalls(builder: QueryBuilder): boolean {
  return builder.has(/where/) || builder.has(/^findByIds?$/) || builder.has(RelationFindOperation);
}

export { UpsertGraphOperation };
