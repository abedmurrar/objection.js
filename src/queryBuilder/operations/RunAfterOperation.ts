import { FunctionOperation } from './FunctionOperation';
import type { OperationOptions, QueryBuilder } from './types';

type RunAfterFunction = (this: QueryBuilder, result: unknown, builder: QueryBuilder) => unknown;

// Whether a `RunAfterOperation` has been created in this process. Until one
// has, no query has one, and `mayExist()` saves a query a walk of its
// operations to look for one.
let created = false;

class RunAfterOperation extends FunctionOperation<RunAfterFunction> {
  constructor(name: string | null, opt?: OperationOptions) {
    super(name, opt);
    created = true;
  }

  static mayExist(): boolean {
    return created;
  }

  onAfter3(builder: QueryBuilder, result: unknown): unknown {
    return (this.func as RunAfterFunction).call(builder, result, builder);
  }
}

export { RunAfterOperation };
