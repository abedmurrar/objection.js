import type { ModelClass, QueryBuilder } from './types';

// The class that knows the columns, the ids and the settings of the rows of `builder`.
// The rows of `castTo(Object)` aren't models, so it's the class of the query for them.
function modelClassOfRows(builder: QueryBuilder): ModelClass {
  const modelClass = builder.resultModelClass();
  return modelClass.isObjectionModelClass ? modelClass : builder.$$fields.modelClass;
}

export { modelClassOfRows };
