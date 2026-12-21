import {
  type DefaultQueryBuilderState,
  defineRelations,
  Model,
  QueryBuilder,
  type QueryBuilderState,
} from 'objection';
import softDelete = require('..');
import { softDelete as named } from '..';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function expectType<T extends true>(_: T): void {}

class Review extends softDelete()(Model) {
  static tableName = 'reviews';
  id!: number;
  score!: number;
  deletedAt!: string | null;
}

class BaseQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  declare '~rebind': BaseQueryBuilder<this['~M'], this['~R'], this['~S']>;
  highScores(): this {
    return this.where('score', '>=', 8);
  }
}

class BaseModel extends Model {
  static get QueryBuilder() {
    return BaseQueryBuilder;
  }
  declare QueryBuilderType: BaseQueryBuilder<this>;
}

class Movie extends named({ column: 'removedAt' })(BaseModel) {
  static tableName = 'movies';
  id!: number;
  title!: string;

  static relationMappings = defineRelations(() => ({
    reviews: {
      relation: Model.HasManyRelation,
      modelClass: Review,
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
  }));
}

export async function queries() {
  const reviews = await Review.query().withDeleted().where('score', '>', 5);
  expectType<Equal<(typeof reviews)[number]['score'], number>>(true);

  const one = await Review.query().onlyDeleted().findById(1);
  expectType<Equal<typeof one extends { score: number } | undefined ? true : false, true>>(true);

  const restored: number = await Review.query().findById(1).restore();
  const deleted: number = await Review.query().findById(1).hardDelete();
  const softDeleted: number = await Review.query().deleteById(1);

  // The methods stay after methods that change the result type.
  await Review.query().findById(1).withDeleted().throwIfNotFound();
  await Review.query().first().onlyDeleted();

  // $query() and $relatedQuery() too.
  const review = await Review.query().findById(1).throwIfNotFound();
  await review.$query().restore();
  await review.$query().hardDelete();

  // A custom query builder keeps its methods.
  const movies = await Movie.query().highScores().withDeleted();
  expectType<Equal<(typeof movies)[number]['title'], string>>(true);
  await Movie.query().withDeleted().highScores();

  const column: string = Movie.softDeleteColumn;

  // @ts-expect-error: no such method.
  Review.query().withDeletd();
  // @ts-expect-error: the column must be a string.
  softDelete({ column: 1 });

  return [restored, deleted, softDeleted, column];
}

// The type of the model's query builder, for a modifier function.
export const includeDeleted = (query: Review['QueryBuilderType']) => query.withDeleted();

export async function modifiers() {
  const movies = await Movie.query()
    .withGraphFetched('reviews')
    .modifyGraph('reviews', includeDeleted);
  expectType<Equal<(typeof movies)[number]['reviews'][number]['score'], number>>(true);

  // The related query builders are the plugin's too.
  await Movie.relatedQuery('reviews').for(1).withDeleted();
  const movie = await Movie.query().findById(1).throwIfNotFound();
  await movie.$relatedQuery('reviews').onlyDeleted().restore();
  return movies;
}
