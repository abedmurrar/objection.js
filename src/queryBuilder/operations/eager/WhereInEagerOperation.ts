import * as promiseUtils from '../../../utils/promiseUtils';

import { EagerOperation } from './EagerOperation';
import { isMsSql, isOracle, isPostgres, isSqlite } from '../../../utils/knexUtils';
import { isObject, asArray, chunk } from '../../../utils/objectUtils';
import { ValidationErrorType } from '../../../model/ValidationError';
import { createModifier } from '../../../utils/createModifier';
import { RelationDoesNotExistError } from '../../../model/RelationDoesNotExistError';
import { RelationOwner } from '../../../relations/RelationOwner';
import { hasStaticHook } from '../../StaticHookArguments';
import { RunAfterOperation } from '../RunAfterOperation';
import { modelClassOfRows } from '../modelClassOfRows';
import { RelationFindOperation } from '../../../relations/RelationFindOperation';
import { isReplaceable, useReplacedKeys } from '../../../relations/replacedKeys';
import type { ReplacedKey } from '../../../relations/replacedKeys';
import { cachedDatabaseRowWriter } from '../../../model/modelDatabaseRows';
import { defineNonEnumerableProperty } from '../../../model/modelUtils';
import type {
  KnexInstance,
  Model,
  ModelClass,
  OperationOptions,
  QueryBuilder,
  Relation,
} from '../types';
import type { RelationExpression } from '../../RelationExpression';

interface RelationToFetch {
  childExpression: RelationExpression;
  relation: Relation;
}

class WhereInEagerOperation extends EagerOperation {
  declare relationsToFetch: RelationToFetch[];
  declare omitProps: string[];
  // The keys of the relations that the rows can have from a joined table.
  declare replacedKeys: ReplacedKey[];

  constructor(name: string | null, opt: OperationOptions) {
    super(name, opt);

    this.relationsToFetch = [];
    this.omitProps = [];
    this.replacedKeys = [];
  }

  // For how many owners a relation is fetched in one query. The owners of a
  // key of more than one column are a list of tuples, which postgres and
  // sqlite turn into an expression as deep as the list is long.
  batchSize(knex: KnexInstance, keySize: number): number {
    if (this.graphOptions.maxBatchSize) {
      return this.graphOptions.maxBatchSize;
    } else if (isPostgres(knex)) {
      // With the default `max_stack_depth` of 2 MB, postgres 17 ran out of stack
      // above 7,691 tuples, whatever their size. A query also has at most
      // 65,535 placeholders, of which 1,000 are left for the other clauses.
      return keySize === 1 ? 10000 : Math.min(4000, Math.floor(64535 / keySize));
    } else if (isMsSql(knex)) {
      // A query has at most 2,100 parameters. 100 are left for the rest.
      return Math.floor(2000 / keySize);
    } else if (isOracle(knex)) {
      // An IN list has at most 1,000 values.
      return 1000;
    } else if (isSqlite(knex)) {
      // SQLITE_MAX_VARIABLE_NUMBER was 999 before SQLite 3.32 and is 32,766
      // since, which the `sqlite3` driver tells. Loading the pets of 5,000
      // people took 25 ms in one query instead of 28 ms in six. An expression
      // is at most 1,000 deep, which the `or` of 998 tuples is.
      if (keySize !== 1) {
        return 900;
      }

      return sqliteVersionNumber(knex) >= 3032000 ? 10000 : 999;
    } else {
      // MySQL and MariaDB took 20,000 tuples of 7 columns.
      return 10000;
    }
  }

  onBuild(builder: QueryBuilder): void {
    const relationsToFetch = findRelationsToFetch(
      builder.$$fields.modelClass,
      this.buildFinalExpression(builder.$$fields.modelClass),
    );

    const { selectionsToAdd, selectedProps, replacedKeys } = findRelationPropsToSelect(
      builder,
      relationsToFetch,
    );

    if (selectionsToAdd.length) {
      builder.select(selectionsToAdd);
    }

    this.relationsToFetch = relationsToFetch;
    this.omitProps = selectedProps;
    this.replacedKeys = replacedKeys;
  }

  // `result` is whatever the query returned: models, a model, or something else
  // like a `count` result.
  async onAfter2(builder: QueryBuilder, result: any): Promise<unknown> {
    const modelClass = modelClassOfRows(builder);

    if (!result) {
      return result;
    }

    const models: Model[] = asArray(result);

    // Check models to be actual objects, to filter out `count` results (#2397).
    if (!models.length || !isObject(models[0])) {
      return result;
    }

    const restoreKeys =
      this.replacedKeys.length === 0
        ? null
        : useReplacedKeys(modelClass, models, this.replacedKeys);

    await promiseUtils.map(
      this.relationsToFetch,
      (it: RelationToFetch) => this.fetchRelation(builder, models, it.relation, it.childExpression),
      { concurrency: modelClass.getConcurrency(builder.$$fields.knex()) },
    );

    restoreKeys?.();

    const intOpt = builder.$$fields.context.options;

    if (!this.omitProps.length || intOpt.keepImplicitJoinProps) {
      return result;
    }

    // Now that relations have been fetched for `models` we can omit the
    // columns that were implicitly selected by this class.
    if (Array.isArray(result) && canCopyWithout(builder, modelClass, result)) {
      const omit = new Set(this.omitProps);

      for (let i = 0, l = result.length; i < l; ++i) {
        result[i] = copyWithout(result[i], omit);
      }

      return result;
    }

    for (let i = 0, l = result.length; i < l; ++i) {
      const model = result[i];

      for (let c = 0, lc = this.omitProps.length; c < lc; ++c) {
        modelClass.omitImpl(model, this.omitProps[c]);
      }
    }

    return result;
  }

  // Loads `relation` for `models`, in batches, and assigns the related models
  // to them. Nothing reads what the queries return, so it isn't collected.
  async fetchRelation(
    builder: QueryBuilder,
    models: Model[],
    relation: Relation,
    expr: RelationExpression,
  ): Promise<void> {
    const modelClass = modelClassOfRows(builder);
    const batchSize = this.batchSize(builder.knex(), relation.ownerProp.size);
    const modelBatches = chunk(models, batchSize);

    await promiseUtils.map(
      modelBatches,
      (batch: Model[]) => this.fetchRelationBatch(builder, batch, relation, expr),
      {
        concurrency: modelClass.getConcurrency(builder.$$fields.knex()),
      },
    );
  }

  fetchRelationBatch(
    builder: QueryBuilder,
    models: Model[],
    relation: Relation,
    expr: RelationExpression,
  ): QueryBuilder | PromiseLike<unknown> {
    if (this.shouldSkipFetched(models, relation, expr)) {
      return this.createSkippedQuery(builder, models, relation, expr);
    }

    const queryBuilder = this.createRelationQuery(builder, relation, expr);
    // `Relation` types the operations it creates as `RelationOperation`.
    const findOperation = relation.find(
      queryBuilder,
      RelationOwner.ofModels(models),
    ) as RelationFindOperation;

    findOperation.alwaysReturnArray = true;
    findOperation.assignResultToOwner = true;
    findOperation.relationProperty = expr.node.$name!;
    findOperation.eager = true;

    queryBuilder.addOperation(findOperation, []);

    for (const modifierName of expr.node.$modify) {
      const modifier = createModifier({
        modifier: modifierName,
        modelClass: relation.relatedModelClass,
        modifiers: this.buildFinalModifiers(builder),
      });

      try {
        modifier(queryBuilder);
      } catch (err) {
        const modelClass = builder.$$fields.modelClass;

        if (err instanceof modelClass.ModifierNotFoundError) {
          throw modelClass.createValidationError({
            type: ValidationErrorType.RelationExpression,
            message: `could not find modifier "${modifierName}" for relation "${relation.name}"`,
          });
        } else {
          throw err;
        }
      }
    }

    // The related models are assigned after the hooks of the query, so that
    // what `afterFind()` or a `runAfter()` of a modifier returns, e.g. filtered
    // models, ends up in the graph. Queries that can't change their result
    // assign them right away, which is faster.
    const relatedModelClass = relation.relatedModelClass;
    findOperation.assignAfterHooks =
      !!relatedModelClass.useAfterFindInGraphs &&
      (hasStaticHook(relatedModelClass as never, 'afterFind') ||
        (RunAfterOperation.mayExist() && queryBuilder.has(RunAfterOperation)));

    if (findOperation.assignAfterHooks) {
      return queryBuilder.then((result) => findOperation.assignResult(queryBuilder, result));
    } else {
      return queryBuilder;
    }
  }

  shouldSkipFetched(models: Model[], relation: Relation, expr: RelationExpression): boolean {
    if (!this.graphOptions.skipFetched) {
      return false;
    }

    if (models.some((it) => it[expr.node.$name!] === undefined)) {
      return false;
    }

    const relationsToFetch = findRelationsToFetch(relation.relatedModelClass as ModelClass, expr);
    const childModels = getRelatedModels(models, expr);

    // We can only skip fetching a relation if all already fetched models
    // have all needed relation properties so that we can fetch the next
    // level of relations.
    for (const { relation } of relationsToFetch) {
      const { ownerProp } = relation;

      for (let c = 0, lc = ownerProp.size; c < lc; ++c) {
        const prop = ownerProp.props[c];

        for (const model of childModels) {
          if (model[prop] === undefined) {
            return false;
          }
        }
      }
    }

    return true;
  }

  createSkippedQuery(
    builder: QueryBuilder,
    models: Model[],
    relation: Relation,
    expr: RelationExpression,
  ): QueryBuilder {
    const childModels = getRelatedModels(models, expr);

    return relation.relatedModelClass
      .query()
      .childQueryOf(builder)
      .findOptions({ dontCallFindHooks: true })
      .withGraphFetched(expr, this.graphOptions)
      .resolve(childModels);
  }

  createRelationQuery(
    builder: QueryBuilder,
    relation: Relation,
    expr: RelationExpression,
  ): QueryBuilder {
    return relation.relatedModelClass
      .query()
      .childQueryOf(builder, { fork: true })
      .withGraphFetched(expr, this.graphOptions)
      .modifiers(this.buildFinalModifiers(builder));
  }

  clone(): this {
    const clone = super.clone();

    clone.relationsToFetch = this.relationsToFetch.slice();
    clone.omitProps = this.omitProps.slice();
    clone.replacedKeys = this.replacedKeys.slice();

    return clone;
  }
}

function findRelationsToFetch(
  modelClass: ModelClass,
  eagerExpression: RelationExpression,
): RelationToFetch[] {
  const relationsToFetch: RelationToFetch[] = [];

  try {
    eagerExpression.forEachChildExpression(modelClass, (childExpression, relation) => {
      relationsToFetch.push({
        childExpression,
        relation,
      } as RelationToFetch);
    });
  } catch (err) {
    if (err instanceof RelationDoesNotExistError) {
      throw modelClass.createValidationError({
        type: ValidationErrorType.RelationExpression,
        message: `unknown relation "${err.relationName}" in an eager expression`,
      });
    }
    throw err;
  }

  return relationsToFetch;
}

function findRelationPropsToSelect(
  builder: QueryBuilder,
  relationsToFetch: RelationToFetch[],
): { selectionsToAdd: unknown[]; selectedProps: string[]; replacedKeys: ReplacedKey[] } {
  const selectionsToAdd: unknown[] = [];
  const replacedKeys: ReplacedKey[] = [];
  const selectedProps: string[] = [];

  // Collect columns that need to be selected for the eager fetch
  // to work that are not currently selected.
  for (const { relation } of relationsToFetch) {
    const ownerProp = relation.ownerProp;

    if (ownerProp.isSelectedByDefault(builder)) {
      continue;
    }

    for (let c = 0, lc = ownerProp.size; c < lc; ++c) {
      const fullCol = ownerProp.ref(builder, c).fullColumn(builder);
      const prop = ownerProp.props[c];
      const col = ownerProp.cols[c];

      if (isReplaceable(builder, ownerProp, c)) {
        if (!replacedKeys.some((it) => it.col === col)) {
          const alias = `objectiontmpgraph${replacedKeys.length}`;
          replacedKeys.push({ prop, col, alias });
          selectionsToAdd.push(ownerProp.ref(builder, c).as(alias));
        }
      } else if (!builder.hasSelectionAs(fullCol, col) && selectionsToAdd.indexOf(fullCol) === -1) {
        selectedProps.push(prop);
        selectionsToAdd.push(fullCol);
      }
    }
  }

  return {
    selectionsToAdd,
    selectedProps,
    replacedKeys,
  };
}

// The properties that a model has without listing them in `Object.keys()`,
// which a copy keeps, see `copyWithout()`.
const NON_ENUMERABLE_MODEL_PROPS = new Set([
  '$$queryProps',
  '$$omitFromJson',
  '$$omitFromDatabaseJson',
]);

// Whether `onAfter2()` can omit the implicitly selected columns by copying the
// models without them. Deleting them turned every model into a dictionary,
// whose properties V8 reads several times slower, and a copy is faster than
// the delete itself. The copies replace the models in the result, before the
// `runAfter()` and `afterFind()` hooks see them, so only a query that holds
// the only references to its models copies them:
// - not a query of a relation, which may have assigned its models to their
//   owners already, e.g. a nested relation of `withGraphFetched()`;
// - not `fetchGraph()`, whose models are the caller's (`resolve()`);
// - not a model class that reads its rows itself, or omits a column its own
//   way with `omitImpl()`;
// - not models with other properties hidden from `Object.keys()`, e.g. ones
//   that the constructor defines, which a copy would lose.
function canCopyWithout(builder: QueryBuilder, modelClass: ModelClass, models: unknown[]): boolean {
  const first = models[0];

  if (
    modelClass.omitImpl !== modelClass.objectionModelClass.omitImpl ||
    !builder.isExecutable() ||
    cachedDatabaseRowWriter(modelClass) == null ||
    !isObject(first) ||
    builder.findOperation((op: unknown) => op instanceof RelationFindOperation) !== null
  ) {
    return false;
  }

  const names = Object.getOwnPropertyNames(first);

  if (names.length !== Object.keys(first).length) {
    for (const name of names) {
      if (
        !Object.prototype.propertyIsEnumerable.call(first, name) &&
        !NON_ENUMERABLE_MODEL_PROPS.has(name)
      ) {
        return false;
      }
    }
  }

  for (const model of models) {
    if (!isObject(model) || Object.getPrototypeOf(model) !== Object.getPrototypeOf(first)) {
      return false;
    }
  }

  return true;
}

// A copy of `model` without the properties in `omit`, with the same
// prototype and the other properties in the same order. Not made with the
// constructor, whose class fields would add properties the model lost.
function copyWithout(model: Model, omit: Set<string>): Model {
  const copy = Object.create(Object.getPrototypeOf(model)) as Model;

  for (const key in model) {
    if (Object.hasOwn(model, key) && !omit.has(key)) {
      copy[key] = model[key];
    }
  }

  for (const prop of NON_ENUMERABLE_MODEL_PROPS) {
    if (Object.hasOwn(model, prop)) {
      defineNonEnumerableProperty(copy, prop, model[prop]);
    }
  }

  return copy;
}

function getRelatedModels(models: Model[], expr: RelationExpression): Model[] {
  const allRelated: Model[] = [];

  for (const model of models) {
    const related = model[expr.node.$name!] as Model | Model[] | undefined;

    if (related) {
      if (Array.isArray(related)) {
        for (const rel of related) {
          allRelated.push(rel);
        }
      } else {
        allRelated.push(related);
      }
    }
  }

  return allRelated;
}

// The version of SQLite that the `sqlite3` driver was built with, like 3052000
// for 3.52.0, or 0 if the driver doesn't tell.
function sqliteVersionNumber(knex: KnexInstance): number {
  const driver = (knex as { client?: { driver?: { VERSION_NUMBER?: unknown } } }).client?.driver;
  const version = driver?.VERSION_NUMBER;
  return typeof version === 'number' ? version : 0;
}

export { WhereInEagerOperation };
