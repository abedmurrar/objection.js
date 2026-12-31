'use strict';

const { ref } = require('@abedmurrar/objection');
const { BaseModel } = require('./BaseModel');

class Movie extends BaseModel {
  static tableName = 'movies';

  // `metadata` is a JSON column.
  static jsonSchema = {
    type: 'object',
    required: ['title'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      title: { type: 'string', minLength: 1, maxLength: 255 },
      releaseYear: { type: ['integer', 'null'], minimum: 1870, maximum: 2100 },
      runtimeMinutes: { type: ['integer', 'null'], minimum: 1 },
      studioId: { type: ['integer', 'null'] },
      directorId: { type: ['integer', 'null'] },
      metadata: {
        type: 'object',
        additionalProperties: false,
        properties: {
          budget: { type: 'number', minimum: 0 },
          boxOffice: { type: 'number', minimum: 0 },
          genres: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  };

  static modifiers = {
    // The columns a list of movies shows.
    // The columns are `ref().model()`, which read the table's alias in a
    // relation's subquery (see Person).
    summary(query) {
      query.select(
        ref('id').model(Movie),
        ref('title').model(Movie),
        ref('releaseYear').model(Movie),
      );
    },

    releasedBetween(query, from, to) {
      if (from !== undefined) {
        query.where(ref('releaseYear').model(Movie), '>=', from);
      }

      if (to !== undefined) {
        query.where(ref('releaseYear').model(Movie), '<=', to);
      }
    },

    // The average score of the movie's reviews, as a column of each movie:
    // a correlated subquery, not a join, so the movies aren't repeated.
    withAverageScore(query) {
      query.select(
        Movie.relatedQuery('reviews').avg('score').as('averageScore'),
        Movie.relatedQuery('reviews').count().as('reviewCount'),
      );
    },
  };

  static relationMappings = {
    director: {
      relation: BaseModel.BelongsToOneRelation,
      modelClass: 'Person',
      join: { from: 'movies.directorId', to: 'people.id' },
    },
    actors: {
      relation: BaseModel.ManyToManyRelation,
      modelClass: 'Person',
      join: {
        from: 'movies.id',
        through: {
          from: 'movie_actors.movieId',
          to: 'movie_actors.personId',
          extra: ['characterName', 'billingOrder'],
        },
        to: 'people.id',
      },
      // The cast in the order of the credits.
      modify: (query) => query.orderBy('movie_actors.billingOrder'),
    },
    producers: {
      relation: BaseModel.ManyToManyRelation,
      modelClass: 'Person',
      join: {
        from: 'movies.id',
        through: {
          from: 'movie_producers.movieId',
          to: 'movie_producers.personId',
          extra: ['credit'],
        },
        to: 'people.id',
      },
    },
    studio: {
      relation: BaseModel.BelongsToOneRelation,
      modelClass: 'Studio',
      join: { from: 'movies.studioId', to: 'studios.id' },
    },
    reviews: {
      relation: BaseModel.HasManyRelation,
      modelClass: 'Review',
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
    poster: {
      relation: BaseModel.HasOneRelation,
      modelClass: 'Poster',
      join: { from: 'movies.id', to: 'posters.movieId' },
    },
  };
}

module.exports = { Movie };
