import { Model, defineRelations } from 'objection';
import Person from './Person';
import Review from './Review';

export default class Movie extends Model {
  id!: number;
  title!: string;
  releaseYear!: number | null;
  directorId!: number | null;

  // Table name is the only required property.
  static tableName = 'movies';

  // Optional JSON schema. This is not the database schema! Nothing is generated
  // based on this. This is only used for validation. Whenever a model instance
  // is created it is checked against this schema. http://json-schema.org/.
  static jsonSchema = {
    type: 'object',
    required: ['title'],

    properties: {
      id: { type: 'integer' },
      title: { type: 'string', minLength: 1, maxLength: 255 },
      releaseYear: { type: ['integer', 'null'] },
      directorId: { type: ['integer', 'null'] },
    },
  };

  // This object defines the relations to other models. The relationMappings
  // property can be a thunk to prevent circular dependencies. The types of the
  // `director`, `actors` and `reviews` relations are inferred from it.
  static relationMappings = defineRelations(() => ({
    director: {
      relation: Model.BelongsToOneRelation,

      // The related model.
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
  }));
}
