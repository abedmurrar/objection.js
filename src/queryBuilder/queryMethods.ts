import { loadsNothing } from './RelationExpression';
import type { QueryBuilder } from './QueryBuilder';
import type { KnexInstance } from './operations/types';
import type { ModelClass } from './QueryBuilderOperationSupport';
import type { QueryBuilderUserContext } from './QueryBuilderUserContext';

// The public methods of a query builder that every query calls, as functions that read the
// fields: V8 looks a method up again on each call when an app has more than four query builder
// classes, see `QueryFields`. A class that has its own version of one of them gets that called.
const METHODS = [
  'aliasFor',
  'context',
  'hasSelects',
  'hasWithGraph',
  'isDelete',
  'isFind',
  'isInsert',
  'isRelate',
  'isUnrelate',
  'isUpdate',
  'knex',
  'resultModelClass',
  'tableName',
  'tableNameFor',
  'tableRef',
  'tableRefFor',
] as const;

type BuilderClass = { prototype: object };

// Returns the function that tells whether a query builder class has its own version of one of the
// methods. Each class is only looked at once, for its first query. The methods of `baseClass`
// are the ones it has now, so a plugin that replaces one in the prototype counts as well.
function createOwnMethodsCheck(baseClass: BuilderClass): (builderClass: BuilderClass) => boolean {
  const methodsOf = ({ prototype }: BuilderClass) =>
    METHODS.map((name) => (prototype as Record<string, unknown>)[name]);
  const methods = methodsOf(baseClass);
  const results = new WeakMap<BuilderClass, boolean>();

  return (builderClass) => {
    let hasOwn = results.get(builderClass);

    if (hasOwn === undefined) {
      hasOwn = methodsOf(builderClass).some((method, i) => method !== methods[i]);
      results.set(builderClass, hasOwn);
    }

    return hasOwn;
  };
}

function contextOf(builder: QueryBuilder): QueryBuilderUserContext {
  const fields = builder.$$fields;
  return fields.hasOwnMethods ? builder.context() : fields.context.userContext;
}

function knexOf(builder: QueryBuilder): KnexInstance {
  const fields = builder.$$fields;
  // The method throws without a knex instance.
  return (fields.hasOwnMethods ? null : fields.knex()) || builder.knex();
}

function isFindQuery(builder: QueryBuilder): boolean {
  const fields = builder.$$fields;
  return fields.hasOwnMethods ? builder.isFind() : !fields.summary().hasWriteOperation;
}

function isInsertQuery(builder: QueryBuilder): boolean {
  const fields = builder.$$fields;
  return fields.hasOwnMethods ? builder.isInsert() : fields.summary().hasInsertOperation;
}

function selectsColumns(builder: QueryBuilder): boolean {
  const fields = builder.$$fields;
  return fields.hasOwnMethods ? builder.hasSelects() : fields.summary().hasSelectOperation;
}

function loadsGraph(builder: QueryBuilder): boolean {
  const fields = builder.$$fields;

  if (fields.hasOwnMethods) {
    return builder.hasWithGraph();
  }

  const { eagerOperation } = fields.summary();
  return eagerOperation !== null && !loadsNothing(eagerOperation.expression);
}

function resultModelClassOf(builder: QueryBuilder): ModelClass {
  const fields = builder.$$fields;
  return fields.hasOwnMethods
    ? builder.resultModelClass()
    : fields.resultModelClass || fields.modelClass;
}

function tableNameOf(builder: QueryBuilder): string {
  const fields = builder.$$fields;
  return fields.hasOwnMethods ? builder.tableName() : fields.tableNameFor(fields.modelClass);
}

function tableRefOf(builder: QueryBuilder): string {
  const fields = builder.$$fields;
  return fields.hasOwnMethods ? builder.tableRef() : fields.tableRefFor(fields.modelClass);
}

export {
  contextOf,
  createOwnMethodsCheck,
  isFindQuery,
  isInsertQuery,
  knexOf,
  loadsGraph,
  resultModelClassOf,
  selectsColumns,
  tableNameOf,
  tableRefOf,
};
