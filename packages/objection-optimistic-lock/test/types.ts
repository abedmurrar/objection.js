import {
  type DefaultQueryBuilderState,
  Model,
  QueryBuilder,
  type QueryBuilderState,
} from 'objection';
import optimisticLock = require('..');
import { optimisticLock as named, OptimisticLockError } from '..';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function expectType<T extends true>(_: T): void {}

class Movie extends optimisticLock()(Model) {
  static tableName = 'movies';
  id!: number;
  title!: string;
  version!: number;
}

class BaseQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  declare '~rebind': BaseQueryBuilder<this['~M'], this['~R'], this['~S']>;
  titled(title: string): this {
    return this.where('title', title);
  }
}

class BaseModel extends Model {
  static get QueryBuilder() {
    return BaseQueryBuilder;
  }
  declare QueryBuilderType: BaseQueryBuilder<this>;
}

class Review extends named({ column: 'revision' })(BaseModel) {
  static tableName = 'reviews';
  id!: number;
  revision!: number;
}

export async function writes() {
  const movie = await Movie.query().findById(1).throwIfNotFound();
  const patched: number = await movie.$query().patch({ title: 'The Longest Night' });
  const fetched = await Movie.query().patchAndFetchById(1, { title: 'Night', version: 2 });
  expectType<Equal<typeof fetched.version, number>>(true);

  // A custom query builder keeps its methods.
  await Review.query().titled('x').patch({ revision: 3 });

  const column: string = Movie.versionColumn;

  try {
    await movie.$query().delete();
  } catch (err) {
    if (err instanceof OptimisticLockError) {
      const status: 409 = err.statusCode;
      const version: number | string | bigint = err.version;
      return [status, version, err.modelClass.tableName];
    }
  }

  // @ts-expect-error: the column must be a string.
  optimisticLock({ column: 1 });

  return [patched, column];
}
