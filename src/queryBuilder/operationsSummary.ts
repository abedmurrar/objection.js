import { QueryBuilderBase } from './QueryBuilderBase';
import { ReferenceBuilder } from './ReferenceBuilder';
import { effectiveWhereScope, hasWhereAncestor } from './whereScopes';
import { DeleteOperation } from './operations/DeleteOperation';
import { FindOperation } from './operations/FindOperation';
import { InsertOperation } from './operations/InsertOperation';
import { InsertSelectOperation } from './operations/InsertSelectOperation';
import { QueryBuilderOperation } from './operations/QueryBuilderOperation';
import { RelateOperation } from './operations/RelateOperation';
import { UnrelateOperation } from './operations/UnrelateOperation';
import { UpdateOperation } from './operations/UpdateOperation';
import { EagerOperation } from './operations/eager/EagerOperation';
import type { SelectOperation } from './operations/select/SelectOperation';
import type { QueryBuilder } from './QueryBuilder';
import type { Operation } from './QueryBuilderOperationSupport';
import type { OperationsSummary } from './QueryFields';

const KIND_WRITE = 1;
const KIND_INSERT = 2;
const KIND_FIND = 4;
const KIND_EAGER = 8;
const KIND_FROM = 16;
const KIND_SELECT = 32;
const KIND_WHERE = 64;
const KIND_JOIN = 128;
const KIND_RANGE = 256;
const KIND_UPDATE = 512;
const RangeSelector = /^(limit|offset)$/;
const baseIs = QueryBuilderOperation.prototype.is;

// One walk answers what a query asks about its operations while it is
// built and executed.
function summarizeOperation(summary: OperationsSummary, op: Operation, isAdded: boolean): boolean {
  const kind = operationKind(op);
  summary.hooks |= op.hookMask();

  if ((kind & KIND_WRITE) !== 0) {
    summary.hasWriteOperation = true;
  }

  if ((kind & KIND_INSERT) !== 0) {
    summary.hasInsertOperation = true;
  }

  if ((kind & KIND_FIND) !== 0) {
    summary.hasFindOperation = true;
  }

  // The first eager operation and the last from operation count, so with
  // more than one, it matters where an added one is.
  if ((kind & KIND_EAGER) !== 0) {
    if (summary.eagerOperation === null) {
      summary.eagerOperation = op as EagerOperation;
    } else if (isAdded) {
      return false;
    }
  }

  if ((kind & KIND_FROM) !== 0) {
    if (isAdded && summary.lastFromOperation !== null) {
      return false;
    }

    summary.lastFromOperation = op;
  }

  // `distinct()` without columns selects no columns.
  if ((kind & KIND_SELECT) !== 0 && !(op as SelectOperation).isDistinctRows) {
    summary.hasSelectOperation = true;
  }

  if ((kind & KIND_JOIN) !== 0) {
    summary.hasJoinOperation = true;
  }

  if ((kind & KIND_RANGE) !== 0) {
    summary.hasRangeOperation = true;
  }

  if ((kind & KIND_WHERE) !== 0) {
    if (!hasWhereAncestor(op)) {
      summary.whereOperationCount += 1;
    }

    if (effectiveWhereScope(op) !== null) {
      summary.hasScopedWhereOperation = true;
    }

    if (!summary.mayHaveSubquery && mayBeSubquery(argsOf(op), MAX_LIST_LENGTH)) {
      summary.mayHaveSubquery = true;
    }
  }

  if ((kind & KIND_UPDATE) !== 0) {
    summary.updateOperation = op;
  }

  return true;
}

// The kinds of an operation that the summary of a query needs, worked out
// once for an operation and its clones.
function operationKind(op: Operation): number {
  let kind = op._kindMask;

  if (kind === -1) {
    // Each class is only asked for once, which is most of the cost.
    if (op.is === baseIs) {
      kind =
        (op instanceof InsertOperation ? KIND_WRITE | KIND_INSERT : 0) |
        // `insertSelect()` sets the table of the query itself.
        (op instanceof InsertSelectOperation ? KIND_WRITE | KIND_INSERT | KIND_FROM : 0) |
        (op instanceof UpdateOperation ? KIND_WRITE | KIND_UPDATE : 0) |
        (op instanceof DeleteOperation ||
        op instanceof RelateOperation ||
        op instanceof UnrelateOperation
          ? KIND_WRITE
          : 0) |
        (op instanceof FindOperation ? KIND_FIND : 0) |
        (op instanceof EagerOperation ? KIND_EAGER : 0) |
        nameKind(op);
    } else {
      // A class like `DelegateOperation` answers `is()` itself.
      kind =
        (op.is(InsertOperation) ? KIND_WRITE | KIND_INSERT : 0) |
        (op.is(InsertSelectOperation) ? KIND_WRITE | KIND_INSERT | KIND_FROM : 0) |
        (op.is(UpdateOperation) ? KIND_WRITE | KIND_UPDATE : 0) |
        (op.is(DeleteOperation) || op.is(RelateOperation) || op.is(UnrelateOperation)
          ? KIND_WRITE
          : 0) |
        (op.is(FindOperation) ? KIND_FIND : 0) |
        (op.is(EagerOperation) ? KIND_EAGER : 0) |
        nameKind(op);
    }

    op._kindMask = kind;
  }

  return kind;
}

// The kinds that the selectors of `buildKnexQuery()`, `hasSelects()` and the
// where grouping find by the name of an operation.
// The names are those of the query builder methods, so they are few.
function nameKind(op: Operation): number {
  let kind = nameKinds.get(op.name);

  if (kind === undefined) {
    // A null name is tested as 'null', as `test()` converts it to a string.
    const name = op.name as string;

    kind =
      (QueryBuilderBase.FromSelector.test(name) ? KIND_FROM : 0) |
      (QueryBuilderBase.SelectSelector.test(name) ? KIND_SELECT : 0) |
      (QueryBuilderBase.WhereSelector.test(name) ? KIND_WHERE : 0) |
      (QueryBuilderBase.JoinSelector.test(name) ? KIND_JOIN : 0) |
      (RangeSelector.test(name) ? KIND_RANGE : 0);

    nameKinds.set(op.name, kind);
  }

  return kind;
}

const nameKinds = new Map<string | null, number>();

// Whether `filterJoinedWrite()` could have something to do. Every write asks
// this, so it doesn't ask knex for its database, which is slow.
function mayFilterWrite(builder: QueryBuilder, summary: OperationsSummary): boolean {
  return (
    summary.hasWriteOperation &&
    !summary.hasInsertOperation &&
    (summary.hasJoinOperation ||
      summary.hasRangeOperation ||
      (summary.mayHaveSubquery &&
        hasPossibleSubquery(builder.$$fields.operations as Operation[])) ||
      summary.updateOperation?.hasSqlValues() === true)
  );
}

// Like `mayHaveSubquery` of the summary, which takes a long list for one that
// could have a subquery, but looks into those too.
function hasPossibleSubquery(operations: Operation[]): boolean {
  for (let i = 0; i < operations.length; ++i) {
    const op = operations[i];

    if (
      ((operationKind(op) & KIND_WHERE) !== 0 && mayBeSubquery(argsOf(op), Infinity)) ||
      (op.childOperations.length !== 0 && hasPossibleSubquery(op.childOperations as Operation[]))
    ) {
      return true;
    }
  }

  return false;
}

// The summary of every query looks into the lists of its where operations up to
// this length. Only writes need to know more.
const MAX_LIST_LENGTH = 5;

function argsOf(op: Operation): unknown {
  return (op as { args?: unknown }).args;
}

// Whether an argument of a where operation could be a subquery or have one. The
// condition of a relation has none: its arguments are a list of references and
// one of ids.
function mayBeSubquery(value: unknown, maxLength: number): boolean {
  if (typeof value !== 'object' || value === null) {
    return typeof value === 'function';
  }

  if (!Array.isArray(value)) {
    return !(value instanceof ReferenceBuilder);
  }

  if (value.length > maxLength) {
    return true;
  }

  for (let i = 0; i < value.length; ++i) {
    if (mayBeSubquery(value[i], maxLength)) {
      return true;
    }
  }

  return false;
}

export { mayFilterWrite, summarizeOperation };
