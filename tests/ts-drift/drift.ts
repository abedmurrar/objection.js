// Compares the hand-written public types in typings/ with the implementation in
// src/, so that neither can gain or lose a member without the other. src/ is
// typed loosely on purpose (no generics, `unknown` arguments), so only the
// names are compared, and that both sides are functions where the typings say
// so, not the signatures.
//
// A failure names the members, like:
//   Type '"newMethod"' does not satisfy the constraint 'never'.
// Declare a new public member in typings/objection/index.d.ts, or, if it's
// internal, add it to the lists below.
import type * as Public from '../../';
import type * as Impl from '../../src/objection.js';
import type { ToJsonOptions as ImplToJsonOptions } from '../../src/model/Model.js';
import type { FetchTableMetadataOptions as ImplFetchTableMetadataOptions } from '../../src/model/modelTableMetadata.js';
import type {
  SnakeCaseOptions as ImplSnakeCaseOptions,
  SnakeCaseMappersOptions as ImplSnakeCaseMappersOptions,
} from '../../src/utils/identifierMapping.js';
import type { JoinOptions as ImplJoinOptions } from '../../src/queryBuilder/join/RelationJoiner.js';
import type { JoinRelatedOptions as ImplJoinRelatedOptions } from '../../src/queryBuilder/operations/JoinRelatedOperation.js';
import type { GraphOptions as ImplEagerOptions } from '../../src/queryBuilder/operations/types.js';
import type { UpsertGraphOptionName } from '../../src/queryBuilder/graph/GraphOptions.js';

type PublicValues = typeof Public;
type ImplValues = typeof Impl;

// Members that only exist in the types, for the type-level machinery.
type TypeOnly = `~${string}` | 'QueryBuilderType' | 'ModelType' | 'ResultType';

// Internal members by their naming convention.
type Internal = `_${string}` | `$$${string}` | 'constructor';

// The implementation's `Model` has `[property: string]: any` for the data of
// the models, which would make every name a member.
type RemoveIndex<T> = {
  [K in keyof T as string extends K ? never : number extends K ? never : K]: T[K];
};

type Missing<A, B, Allowed = never> = Exclude<keyof A, keyof B | Allowed | TypeOnly | Internal>;

// The names of the members that are functions in `A` but not in `B`.
type NotFunctions<A, B> = {
  [K in keyof A & keyof B]: A[K] extends (...args: any[]) => any
    ? B[K] extends (...args: any[]) => any
      ? never
      : K
    : never;
}[keyof A & keyof B];

// Fails with the names when `T` isn't `never`.
function none<_T extends never>() {}

// Undocumented members of the implementation, which the typings leave out.
// Only members that apps don't call belong here: a method that apps call needs
// a declaration in typings/objection/index.d.ts and a section in the docs. Before
// 4.8.3, tableRef(), tableName() and emptyInstance() were listed here, so their
// missing types weren't noticed.

type InternalModelMembers =
  | '$hasId'
  | '$hasProps'
  | '$idKey'
  | '$isObjectionModel'
  | '$objectionModelClass'
  | '$propKey'
  | '$ref'
  | '$values';

type InternalModelStatics =
  | 'JoinEagerAlgorithm'
  | 'ModifierNotFoundError'
  | 'NaiveEagerAlgorithm'
  | 'WhereInEagerAlgorithm'
  | 'defaultFindOptions'
  | 'ensureModel'
  | 'ensureModelArray'
  | 'getColumnNameMappers'
  | 'getConcurrency'
  | 'getDefaultGraphOptions'
  | 'getIdColumn'
  | 'getIdColumnArray'
  | 'getIdProperty'
  | 'getIdPropertyArray'
  | 'getIdRelationProperty'
  | 'getJsonAttributes'
  | 'getJsonSchema'
  | 'getModifiers'
  | 'getReadOnlyAttributes'
  | 'getRelatedFindQueryMutates'
  | 'getRelatedInsertQueryMutates'
  | 'getRelationMappings'
  | 'getRelationNames'
  | 'getRelationUnsafe'
  | 'getTableName'
  | 'getValidator'
  | 'getVirtualAttributes'
  | 'isObjectionModelClass'
  | 'joinTableAlias'
  | 'objectionModelClass'
  | 'omitImpl'
  | 'onCreateQuery'
  | 'uniqueTag';

type InternalQueryBuilderMembers =
  // Documented as not in the types (doc/api/query-builder/other-methods.md).
  | 'off'
  | 'toString'
  | 'addOperation'
  | 'addOperationToFront'
  | 'addOperationUsingMethod'
  | 'allowedGraphExpression'
  | 'baseCloneInto'
  | 'callAsyncOperationMethod'
  | 'callMaybeAsyncOperationMethod'
  | 'callOperationMethod'
  | 'childQueryOf'
  | 'clearModifiers'
  | 'clearReject'
  | 'clearResolve'
  | 'clearWithGraphFetched'
  | 'copyFrom'
  | 'createOperationsSummary'
  | 'deleteOperationFactory'
  | 'everyOperation'
  | 'executeOnBuild'
  | 'executeOnBuildKnex'
  | 'executeOnBuildOf'
  | 'findAllSelections'
  | 'findLastOperation'
  | 'findOperation'
  | 'findOperationFactory'
  | 'findOptions'
  | 'findSelection'
  | 'forEachOperation'
  | 'fromJS'
  | 'fullIdColumn'
  | 'fullIdColumnFor'
  | 'graphModifiersAtPath'
  | 'hasSelection'
  | 'hasSelectionAs'
  | 'insertOperationFactory'
  | 'internalContext'
  | 'internalOptions'
  | 'isExplicitlyResolvedOrRejected'
  | 'isObjectionQueryBuilderBase'
  | 'isPartial'
  | 'isSelectAll'
  | 'needsWhereGrouping'
  | 'operationsSummary'
  | 'parentQuery'
  | 'patchOperationFactory'
  | 'relateOperationFactory'
  | 'removeChildOperationsByHookName'
  | 'removeOperation'
  | 'replaceOperation'
  | 'resultModelClass'
  | 'subqueryOf'
  | 'summarizeOperation'
  | 'summarizeOperations'
  | 'toFindQuery'
  | 'toSql'
  | 'traverse'
  | 'unrelateOperationFactory'
  | 'unsafeKnex'
  | 'updateOperationFactory';

// The exports of the package.
none<Missing<PublicValues, ImplValues>>();
none<Missing<ImplValues, PublicValues>>();
none<NotFunctions<PublicValues, ImplValues>>();

// Model instances.
type PublicModel = Public.Model;
type ImplModel = RemoveIndex<InstanceType<ImplValues['Model']>>;

none<Missing<PublicModel, ImplModel>>();
none<Missing<ImplModel, PublicModel, InternalModelMembers>>();
none<NotFunctions<PublicModel, ImplModel>>();

// Model classes.
type PublicModelClass = PublicValues['Model'];
type ImplModelClass = ImplValues['Model'];

none<Missing<PublicModelClass, ImplModelClass>>();
none<Missing<ImplModelClass, PublicModelClass, InternalModelStatics>>();
none<NotFunctions<PublicModelClass, ImplModelClass>>();

// Query builders.
type PublicQueryBuilder = Public.QueryBuilder<Public.Model>;
type ImplQueryBuilder = InstanceType<ImplValues['QueryBuilder']>;

none<Missing<PublicQueryBuilder, ImplQueryBuilder>>();
none<Missing<ImplQueryBuilder, PublicQueryBuilder, InternalQueryBuilderMembers>>();
none<NotFunctions<PublicQueryBuilder, ImplQueryBuilder>>();

// Option objects. The names above are compared, but not the signatures, so a
// missing option, like the `fetchStrategy` of `upsertGraph()` before 4.8.3,
// went unnoticed. The keys of the option types are compared both ways. The
// other bugs that 4.8.3 fixed were argument types and overloads, which only
// the tests in tests/ts catch.
type Keys<T> = keyof RemoveIndex<T>;
type MissingKeys<A, B, Allowed = never> = Exclude<A, B | Allowed>;

none<MissingKeys<Keys<Public.ToJsonOptions>, Keys<ImplToJsonOptions>>>();
none<MissingKeys<Keys<ImplToJsonOptions>, Keys<Public.ToJsonOptions>>>();

// `parentBuilder` is passed by `fetchTableMetadata()` of the query builder.
none<MissingKeys<Keys<Public.FetchTableMetadataOptions>, Keys<ImplFetchTableMetadataOptions>>>();
none<
  MissingKeys<
    Keys<ImplFetchTableMetadataOptions>,
    Keys<Public.FetchTableMetadataOptions>,
    'parentBuilder'
  >
>();

none<MissingKeys<Keys<Public.KnexSnakeCaseMappersOptions>, Keys<ImplSnakeCaseOptions>>>();
none<MissingKeys<Keys<ImplSnakeCaseOptions>, Keys<Public.KnexSnakeCaseMappersOptions>>>();
none<MissingKeys<Keys<Public.SnakeCaseMappersOptions>, Keys<ImplSnakeCaseMappersOptions>>>();
none<MissingKeys<Keys<ImplSnakeCaseMappersOptions>, Keys<Public.SnakeCaseMappersOptions>>>();

none<MissingKeys<Keys<Public.JoinRelatedOptions>, Keys<ImplJoinRelatedOptions>>>();
none<MissingKeys<Keys<ImplJoinRelatedOptions>, Keys<Public.JoinRelatedOptions>>>();

// `GraphOptions` are the options of both `withGraphJoined()` and
// `withGraphFetched()`. `skipFetched` is an option of `fetchGraph()`.
type ImplGraphOptionKeys = Keys<ImplJoinOptions> | Keys<ImplEagerOptions>;
none<MissingKeys<Keys<Public.GraphOptions>, ImplGraphOptionKeys>>();
none<MissingKeys<ImplGraphOptionKeys, Keys<Public.GraphOptions>, 'skipFetched'>>();

none<MissingKeys<Keys<Public.UpsertGraphOptions>, UpsertGraphOptionName>>();
none<MissingKeys<UpsertGraphOptionName, Keys<Public.UpsertGraphOptions>>>();
// `insertGraph()` takes a part of them.
none<MissingKeys<Keys<Public.InsertGraphOptions>, UpsertGraphOptionName>>();
