// The custom query builder example of doc/fork/typescript.md. It must keep compiling.
import {
  type DefaultQueryBuilderState,
  Model,
  type ModelRow,
  QueryBuilder,
  type QueryBuilderState,
} from '../../../';
import { expectType } from '../_utils/expect';

class MyQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  declare '~rebind': MyQueryBuilder<this['~M'], this['~R'], this['~S']>;

  active(): this {
    return this.whereNull('deletedAt');
  }

  softDelete() {
    return this.patch<{ deletedAt: Date }>({ deletedAt: new Date() });
  }
}

class BaseModel extends Model {
  static QueryBuilder = MyQueryBuilder;
  declare QueryBuilderType: MyQueryBuilder<this>;
}

class Person extends BaseModel {
  static tableName = 'people';

  id!: number;
  name!: string;
  deletedAt!: Date | null;
}

export async function customQueryBuilder() {
  const person = await Person.query().active().findById(1).active();
  expectType<ModelRow<Person> | undefined>()(person);

  const numDeleted = await Person.query().where('id', 1).softDelete();
  expectType<number>()(numDeleted);
}

// A query builder class for each model.
abstract class SharedQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  abstract '~rebind': any;

  active(): this {
    return this.whereNull('deletedAt');
  }
}

abstract class SharedModel extends Model {
  abstract QueryBuilderType: any;
}

class ReviewQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends SharedQueryBuilder<M, R, S> {
  declare '~rebind': ReviewQueryBuilder<this['~M'], this['~R'], this['~S']>;

  good(): this {
    return this.where('score', '>=', 4);
  }
}

class Review extends SharedModel {
  static tableName = 'reviews';
  static QueryBuilder = ReviewQueryBuilder;
  declare QueryBuilderType: ReviewQueryBuilder<this>;

  id!: number;
  score!: number;
  author?: Person;
}

// @ts-expect-error
export class ForgotTheType extends SharedModel {}

// @ts-expect-error
export class ForgotRebind<M extends Model> extends SharedQueryBuilder<M> {}

export async function queryBuilderForEachModel() {
  const review = await Review.query().active().good().first();
  expectType<ModelRow<Review> | undefined>()(review);

  const withAuthor = await Review.query().withGraphFetched('author').good();
  expectType<ModelRow<Person> | undefined>()(withAuthor[0].author);

  // @ts-expect-error
  Review.query().good().noSuchMethod();
}
