import { isFunction, isRegExp, isString } from '../utils/objectUtils';
import type { OperationClass } from './operations/types';
import type {
  Operation,
  OperationCallback,
  OperationSelector,
} from './QueryBuilderOperationSupport';

// Operation selectors are `true` (every operation), a regex or a string that
// is matched against the operation name, an operation class, or a predicate.
// Queries walk their operations many times, so the selector is classified
// once per walk instead of being wrapped in a new function.
const SELECT_ALL = 0;
const SELECT_REGEX = 1;
const SELECT_NAME = 2;
const SELECT_CLASS = 3;
const SELECT_PREDICATE = 4;
const SELECT_NONE = 5;

type SelectorKind =
  | typeof SELECT_ALL
  | typeof SELECT_REGEX
  | typeof SELECT_NAME
  | typeof SELECT_CLASS
  | typeof SELECT_PREDICATE
  | typeof SELECT_NONE;

function selectorKind(operationSelector: OperationSelector): SelectorKind {
  if (operationSelector === true) {
    return SELECT_ALL;
  } else if (isRegExp(operationSelector)) {
    return SELECT_REGEX;
  } else if (isString(operationSelector)) {
    return SELECT_NAME;
  } else if (
    isFunction(operationSelector) &&
    (operationSelector as { isObjectionQueryBuilderOperationClass?: unknown })
      .isObjectionQueryBuilderOperationClass
  ) {
    return SELECT_CLASS;
  } else if (isFunction(operationSelector)) {
    return SELECT_PREDICATE;
  } else {
    return SELECT_NONE;
  }
}

function matchesSelector(
  op: Operation,
  kind: SelectorKind,
  operationSelector: OperationSelector,
): unknown {
  switch (kind) {
    case SELECT_ALL:
      return true;
    case SELECT_REGEX:
      // A null name is tested as 'null', as `test()` converts it to a string.
      return (operationSelector as RegExp).test(op.name as string);
    case SELECT_NAME:
      return op.name === operationSelector;
    case SELECT_CLASS:
      return op.is(operationSelector as OperationClass);
    case SELECT_PREDICATE:
      return (operationSelector as (op: Operation) => unknown)(op);
    default:
      return false;
  }
}

// Visits the operations and their descendants depth first, each operation
// before its children. Returns false if the callback stopped the walk by
// returning false. The arrays are read as the walk goes, so operations that
// the callback adds are visited too, as before. The `onBuild()` hooks, which can
// remove operations, are called by `executeOnBuildOf()`.
function visitOperations(
  operations: Operation[],
  kind: SelectorKind,
  operationSelector: OperationSelector,
  callback: OperationCallback,
  match: boolean,
): boolean {
  // A plain loop: every query comes here several times.
  for (let i = 0; i < operations.length; ++i) {
    const op = operations[i];

    if (matchesSelector(op, kind, operationSelector) === match && callback(op) === false) {
      return false;
    }

    if (
      op.childOperations.length !== 0 &&
      visitOperations(op.childOperations, kind, operationSelector, callback, match) === false
    ) {
      return false;
    }
  }

  return true;
}

// Calls `callback` for the operations that `operationSelector` matches, or with
// `match` false for the others.
function forEachOperation(
  operations: Operation[],
  operationSelector: OperationSelector,
  callback: OperationCallback,
  match: boolean,
): void {
  visitOperations(operations, selectorKind(operationSelector), operationSelector, callback, match);
}

export { forEachOperation };
