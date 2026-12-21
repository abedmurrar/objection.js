import { Model, defineRelations, type QueryBuilder } from 'objection';
import Movie from './Movie';

export default class Person extends Model {
  id!: number;
  name!: string;
  birthDate!: string | null;
  mentorId!: number | null;
  contact?: {
    email?: string;
    phone?: string;
  };

  // Table name is the only required property.
  static tableName = 'people';

  // Optional JSON schema. This is not the database schema! Nothing is generated
  // based on this. This is only used for validation. Whenever a model instance
  // is created it is checked against this schema. http://json-schema.org/.
  static jsonSchema = {
    type: 'object',
    required: ['name'],

    properties: {
      id: { type: 'integer' },
      name: { type: 'string', minLength: 1, maxLength: 255 },
      birthDate: { type: ['string', 'null'] },
      mentorId: { type: ['integer', 'null'] },

      // An object property is stored as JSON in the `contact` column.
      contact: {
        type: 'object',
        properties: {
          email: { type: 'string' },
          phone: { type: 'string' },
        },
      },
    },
  };

  // Modifiers are reusable query snippets that can be used in various places.
  // Without a type annotation, the modifier names and their arguments are
  // checked in `modify('searchByName', name)`.
  static modifiers = {
    // Our example modifier is a semi-dumb fuzzy name match. We split the
    // name into pieces using whitespace and then try to match each of those
    // pieces to the start of any word of the `name` column.
    searchByName(query: QueryBuilder<Person>, name: string) {
      // This `where` simply creates parentheses so that other `where`
      // statements don't get mixed with these.
      query.where((query) => {
        for (const namePart of name.trim().split(/\s+/)) {
          // `%` and `_` in the input are matched as themselves, not as
          // wildcards of `like`.
          const part = namePart.toLowerCase().replace(/[\\%_]/g, '\\$&');

          // The first word of the name, or a word after a space.
          query.orWhereRaw('lower(??) like ? escape ?', ['name', part + '%', '\\']);
          query.orWhereRaw('lower(??) like ? escape ?', ['name', '% ' + part + '%', '\\']);
        }
      });
    },
  };

  // This object defines the relations to other models. The relationMappings
  // property can be a thunk to prevent circular dependencies. The types of the
  // relation properties (`directedMovies`, `actedIn`, `mentor` and `mentees`)
  // are inferred from it, so they don't need to be declared.
  static relationMappings = defineRelations(() => ({
    directedMovies: {
      relation: Model.HasManyRelation,
      // The related model. This can be either a Model subclass constructor or an
      // absolute file path to a module that exports one.
      modelClass: Movie,
      join: {
        from: 'people.id',
        to: 'movies.directorId',
      },
    },

    actedIn: {
      relation: Model.ManyToManyRelation,
      modelClass: Movie,
      join: {
        from: 'people.id',
        // ManyToMany relation needs the `through` object to describe the join table.
        through: {
          from: 'movie_actors.personId',
          to: 'movie_actors.movieId',
          // Columns of the join table that are read and written with the movies.
          extra: ['characterName'],
        },
        to: 'movies.id',
      },
    },

    mentor: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: {
        from: 'people.mentorId',
        to: 'people.id',
      },
    },

    mentees: {
      relation: Model.HasManyRelation,
      modelClass: Person,
      join: {
        from: 'people.id',
        to: 'people.mentorId',
      },
    },
  }));
}
