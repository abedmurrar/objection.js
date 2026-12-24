import { defineRelations, type QueryBuilder } from '@abedmurrar/objection';
import { BaseModel } from './BaseModel.ts';
import { Movie } from './Movie.ts';
import { MovieActor } from './MovieActor.ts';

// An actor or a director: one person can act in one movie and direct another.
export class Person extends BaseModel {
  static tableName = 'people';

  declare id: number;
  declare name: string;

  static jsonSchema = {
    type: 'object',
    required: ['name'],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      name: { type: 'string', minLength: 1, maxLength: 255 },
    },
  };

  static modifiers = {
    summary(query: QueryBuilder<Person>) {
      query.select(Person.ref('id'), Person.ref('name'));
    },
  };

  // Movie imports Person and Person imports Movie. That's fine with
  // ECMAScript modules: the function runs when objection first needs the
  // relations, after both modules have loaded.
  static relationMappings = defineRelations(() => ({
    directedMovies: {
      relation: BaseModel.HasManyRelation,
      modelClass: Movie,
      join: { from: 'people.id', to: 'movies.directorId' },
      modify: (query: QueryBuilder<Movie>) => query.orderBy('movies.releaseYear', 'desc'),
    },
    actedIn: {
      relation: BaseModel.ManyToManyRelation,
      modelClass: Movie,
      join: {
        from: 'people.id',
        through: {
          modelClass: MovieActor,
          from: 'movie_actors.personId',
          to: 'movie_actors.movieId',
          extra: ['characterName'],
        },
        to: 'movies.id',
      },
      modify: (query: QueryBuilder<Movie>) => query.orderBy('movies.releaseYear', 'desc'),
    },
  }));
}
