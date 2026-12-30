import { InsertOperation } from './InsertOperation';
import { DelegateOperation } from './DelegateOperation';
import { canFetchWithReturning } from './fetchWithReturning';
import { valuesKey } from '../../model/modelValues';
import { readStoredKeys } from '../../relations/equalTexts';
import { asArray } from '../../utils/objectUtils';
import type { Model, OperationOptions, QueryBuilder } from './types';

class InsertAndFetchOperation extends DelegateOperation {
  declare delegate: InsertOperation;
  // Whether the insert returns the rows with `returning *`, instead of a find
  // query after it reading them, see `canFetchWithReturning()`. Set in each
  // execution.
  declare returnsRows: boolean;

  constructor(name: string | null, opt: OperationOptions) {
    super(name, opt);

    if (!this.delegate.is(InsertOperation)) {
      throw new Error('Invalid delegate');
    }

    this.returnsRows = false;
  }

  get models(): Model[] {
    return this.delegate.models;
  }

  onBefore3(builder: QueryBuilder, result: unknown): unknown {
    // With `onConflict()`, the find query reads the stored row of an ignored
    // model that has an id, which `returning` doesn't return.
    this.returnsRows = !builder.has('onConflict') && canFetchWithReturning(builder);
    return super.onBefore3(builder, result);
  }

  onBuild(builder: QueryBuilder): void {
    if (this.returnsRows) {
      // `InsertOperation` merges the returned rows into the models.
      builder.returning('*');
    }

    super.onBuild(builder);
  }

  async onAfter2(builder: QueryBuilder, inserted: unknown): Promise<unknown> {
    const modelClass = builder.modelClass();
    const insertedModels = await super.onAfter2(builder, inserted);

    if (this.returnsRows) {
      return insertedModels;
    }

    // Models without identifiers can't be fetched. This happens when a row
    // with a database generated identifier is ignored by `onConflict()`.
    const insertedModelArray = asArray(insertedModels as Model | Model[]).filter(
      (model) => model && model.$hasId(),
    );
    const ids = insertedModelArray.map((model) => model.$id());

    if (ids.length === 0) {
      return insertedModels;
    }

    const fetchedModels: Model[] = await modelClass
      .query()
      .childQueryOf(builder)
      .findByIds(ids)
      .castTo(builder.resultModelClass());

    // `castTo()` can give the fetched models another `idColumn`.
    const idProps = modelClass.getIdPropertyArray();
    const idOf = (model: Model) => idProps.map((prop) => model[prop]);
    const modelsByKey = new Map(fetchedModels.map((model) => [valuesKey(idOf(model)), model]));

    // The row can have its id in another way than the model: a UUID in lower case,
    // or a `Date` for `'2026-01-02'`.
    const insertedIds = insertedModelArray.map(idOf);
    const storedKeys = await readStoredKeys(
      builder,
      { table: builder.tableNameFor(modelClass), columns: modelClass.getIdColumnArray() },
      insertedIds.filter((id) => !modelsByKey.has(valuesKey(id))),
    );

    // Instead of returning the freshly fetched models, update the input
    // models with the fresh values.
    insertedModelArray.forEach((insertedModel, i) => {
      const key = storedKeys.get(insertedIds[i]) ?? valuesKey(insertedIds[i]);
      insertedModel.$set(modelsByKey.get(key));
    });

    return insertedModels;
  }
}

export { InsertAndFetchOperation };
