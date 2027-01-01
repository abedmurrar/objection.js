import { valuesKey } from '../../model/modelValues';
import { readStoredKeys } from '../../relations/equalTexts';
import type { Model, QueryBuilder } from './types';

// The model of `fetched` that has the row of each of `models`, by their ids. The row
// can have its id in another way than the model: a UUID in lower case, or a `Date` for
// `'2026-01-02'`.
async function matchFetchedModels(
  builder: QueryBuilder,
  models: Model[],
  fetched: Model[],
): Promise<(Model | undefined)[]> {
  // `castTo()` can give the fetched models another `idColumn`.
  const modelClass = builder.$$fields.modelClass;
  const idProps = modelClass.getIdPropertyArray();
  const idOf = (model: Model) => idProps.map((prop) => model[prop]);
  const fetchedByKey = new Map(fetched.map((model) => [valuesKey(idOf(model)), model]));

  const ids = models.map(idOf);
  const storedKeys = await readStoredKeys(
    builder,
    { table: builder.tableNameFor(modelClass), columns: modelClass.getIdColumnArray() },
    ids.filter((id) => !fetchedByKey.has(valuesKey(id))),
  );

  return ids.map((id) => fetchedByKey.get(storedKeys.get(id) ?? valuesKey(id)));
}

export { matchFetchedModels };
