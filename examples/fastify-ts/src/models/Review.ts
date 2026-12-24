import { defineRelations } from '@abedmurrar/objection';
import { BaseModel } from './BaseModel.ts';
import { Movie } from './Movie.ts';

export class Review extends BaseModel {
  static tableName = 'reviews';

  declare id: number;
  declare movieId: number;
  declare score: number;
  declare body: string | null;
  // Set by the database (`DEFAULT now()`). pg returns timestamptz as a Date.
  declare createdAt: Date;

  // No `createdAt`: with `additionalProperties: false`, a client can't set it.
  static jsonSchema = {
    type: 'object',
    required: ['score'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      movieId: { type: 'integer' },
      score: { type: 'integer', minimum: 1, maximum: 10 },
      body: { type: ['string', 'null'], maxLength: 10000 },
    },
  };

  static relationMappings = defineRelations(() => ({
    movie: {
      relation: BaseModel.BelongsToOneRelation,
      modelClass: Movie,
      join: { from: 'reviews.movieId', to: 'movies.id' },
    },
  }));
}
