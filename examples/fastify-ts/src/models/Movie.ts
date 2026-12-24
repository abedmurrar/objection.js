import { defineRelations, type QueryBuilder } from '@abedmurrar/objection';
import { BaseModel } from './BaseModel.ts';
import { MovieActor } from './MovieActor.ts';
import { Person } from './Person.ts';
import { Review } from './Review.ts';

export interface MovieMetadata {
  genres?: string[];
  budget?: number;
}

export class Movie extends BaseModel {
  static tableName = 'movies';

  // The columns. `declare` only gives them a type: Node removes the line, and
  // the class gets no field of its own. `id!: number` would become `id;`, a
  // field set to `undefined` in every new Movie.
  declare id: number;
  declare title: string;
  declare releaseYear: number | null;
  declare directorId: number | null;
  // A jsonb column: objection stringifies and parses it because the schema
  // says it's an object.
  declare metadata: MovieMetadata | null;

  // What `insert()`, `patch()` and the graph methods check, before any SQL.
  static jsonSchema = {
    type: 'object',
    required: ['title'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      title: { type: 'string', minLength: 1, maxLength: 255 },
      releaseYear: { type: ['integer', 'null'], minimum: 1870, maximum: 2100 },
      directorId: { type: ['integer', 'null'] },
      metadata: {
        type: ['object', 'null'],
        additionalProperties: false,
        properties: {
          genres: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 50 } },
          budget: { type: 'number', minimum: 0 },
        },
      },
    },
  };

  // No type annotation on `modifiers`: the types then know the names and the
  // parameters, so `modify('sumary')` and `modify('releasedBetween', 'x')` are
  // errors.
  static modifiers = {
    // The columns of a list of movies. `Movie.ref()` checks the column names
    // and adds the table's name.
    summary(query: QueryBuilder<Movie>) {
      query.select(Movie.ref('id'), Movie.ref('title'), Movie.ref('releaseYear'));
    },

    releasedBetween(query: QueryBuilder<Movie>, from?: number, to?: number) {
      if (from !== undefined) {
        query.where(Movie.ref('releaseYear'), '>=', from);
      }

      if (to !== undefined) {
        query.where(Movie.ref('releaseYear'), '<=', to);
      }
    },

    // The average score and the number of reviews, as columns of each movie:
    // correlated subqueries, not a join, so the movies aren't repeated.
    withScores(query: QueryBuilder<Movie>) {
      query.select(
        Movie.relatedQuery('reviews').avg('score').as('averageScore'),
        Movie.relatedQuery('reviews').count().as('reviewCount'),
      );
    },
  };

  // The types of the relations are inferred from the mappings: a loaded
  // `director` is a `Person | null`, `actors` are people with `characterName`
  // and `billingOrder`. `defineRelations()` keeps the names of `extra`.
  static relationMappings = defineRelations(() => ({
    director: {
      relation: BaseModel.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'movies.directorId', to: 'people.id' },
    },
    actors: {
      relation: BaseModel.ManyToManyRelation,
      modelClass: Person,
      join: {
        from: 'movies.id',
        through: {
          modelClass: MovieActor,
          from: 'movie_actors.movieId',
          to: 'movie_actors.personId',
          extra: ['characterName', 'billingOrder'],
        },
        to: 'people.id',
      },
      // The cast in the order of the credits.
      modify: (query: QueryBuilder<Person>) => query.orderBy('movie_actors.billingOrder'),
    },
    reviews: {
      relation: BaseModel.HasManyRelation,
      modelClass: Review,
      join: { from: 'movies.id', to: 'reviews.movieId' },
      // No `modify` here: it would run in `relatedQuery('reviews')` too, and
      // PostgreSQL rejects the ORDER BY of `withScores`' avg() subquery. The
      // movie's page orders the reviews (see getMovie()).
    },
  }));
}
