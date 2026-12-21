'use strict';

const { Model } = require('objection');

class Movie extends Model {
  // Table name is the only required property.
  static get tableName() {
    return 'movies';
  }

  // Optional JSON schema. This is not the database schema! Nothing is generated
  // based on this. This is only used for validation. Whenever a model instance
  // is created it is checked against this schema. http://json-schema.org/.
  static get jsonSchema() {
    return {
      type: 'object',
      required: ['title'],

      properties: {
        id: { type: 'integer' },
        title: { type: 'string', minLength: 1, maxLength: 255 },
        releaseYear: { type: ['integer', 'null'] },
        directorId: { type: ['integer', 'null'] },
      },
    };
  }

  static get relationMappings() {
    // One way to prevent circular references
    // is to require the model classes here.
    const Person = require('./Person');
    const Review = require('./Review');

    return {
      director: {
        relation: Model.BelongsToOneRelation,

        // The related model. This can be either a Model subclass constructor or an
        // absolute file path to a module that exports one.
        modelClass: Person,

        join: {
          from: 'movies.directorId',
          to: 'people.id',
        },
      },

      actors: {
        relation: Model.ManyToManyRelation,
        modelClass: Person,

        join: {
          from: 'movies.id',
          // ManyToMany relation needs the `through` object to describe the join table.
          through: {
            from: 'movie_actors.movieId',
            to: 'movie_actors.personId',
            // Columns of the join table that are read and written with the actors.
            extra: ['characterName'],
          },
          to: 'people.id',
        },
      },

      reviews: {
        relation: Model.HasManyRelation,
        modelClass: Review,

        join: {
          from: 'movies.id',
          to: 'reviews.movieId',
        },
      },
    };
  }
}

module.exports = Movie;
