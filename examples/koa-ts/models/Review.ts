import { Model, defineRelations } from 'objection';
import Movie from './Movie';

export default class Review extends Model {
  id!: number;
  movieId!: number;
  score!: number;
  body!: string | null;

  // Table name is the only required property.
  static tableName = 'reviews';

  // Optional JSON schema. This is not the database schema! Nothing is generated
  // based on this. This is only used for validation. Whenever a model instance
  // is created it is checked against this schema. http://json-schema.org/.
  static jsonSchema = {
    type: 'object',
    required: ['score'],

    properties: {
      id: { type: 'integer' },
      movieId: { type: 'integer' },
      score: { type: 'integer', minimum: 1, maximum: 10 },
      body: { type: ['string', 'null'] },
    },
  };

  // This object defines the relations to other models. The relationMappings
  // property can be a thunk to prevent circular dependencies. The type of the
  // `movie` relation is inferred from it. Don't annotate its type, that would
  // hide it.
  static relationMappings = defineRelations(() => ({
    movie: {
      relation: Model.BelongsToOneRelation,
      // The related model.
      modelClass: Movie,

      join: {
        from: 'reviews.movieId',
        to: 'movies.id',
      },
    },
  }));
}
