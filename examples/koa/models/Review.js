'use strict';

const { Model } = require('objection');

class Review extends Model {
  // Table name is the only required property.
  static get tableName() {
    return 'reviews';
  }

  // Optional JSON schema. This is not the database schema! Nothing is generated
  // based on this. This is only used for validation. Whenever a model instance
  // is created it is checked against this schema. http://json-schema.org/.
  static get jsonSchema() {
    return {
      type: 'object',
      required: ['score'],

      properties: {
        id: { type: 'integer' },
        movieId: { type: 'integer' },
        score: { type: 'integer', minimum: 1, maximum: 10 },
        body: { type: ['string', 'null'] },
      },
    };
  }

  // This object defines the relations to other models.
  static get relationMappings() {
    // One way to prevent circular references
    // is to require the model classes here.
    const Movie = require('./Movie');

    return {
      movie: {
        relation: Model.BelongsToOneRelation,

        // The related model. This can be either a Model subclass constructor or an
        // absolute file path to a module that exports one.
        modelClass: Movie,

        join: {
          from: 'reviews.movieId',
          to: 'movies.id',
        },
      },
    };
  }
}

module.exports = Review;
