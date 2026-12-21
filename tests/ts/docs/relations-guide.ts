// The examples of the "Relations" guide (doc/guide/relations.md), on the
// example schema of the docs (doc/examples/movies.js).
import {
  defineRelations,
  Model,
  type ModelInstance,
  type ModelRow,
  type RelationsOf,
} from '../../../';
import { expectType } from '../_utils/expect';

class Studio extends Model {
  static override tableName = 'studios';

  id!: number;

  static override relationMappings = defineRelations(() => ({
    movies: {
      relation: Model.HasManyRelation,
      modelClass: Movie,
      join: { from: 'studios.id', to: 'movies.studioId' },
    },
  }));
}

interface Studio extends RelationsOf<typeof Studio> {}

class MovieActor extends Model {
  static override tableName = 'movie_actors';
  static override idColumn = ['movieId', 'personId'];

  movieId!: number;
  personId!: number;
  characterName!: string | null;
}

class Movie extends Model {
  static override tableName = 'movies';

  id!: number;
  title!: string;
  directorId!: number | null;

  static override relationMappings = defineRelations(() => ({
    director: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'movies.directorId', to: 'people.id' },
    },
  }));
}

class Person extends Model {
  static override tableName = 'people';

  id!: number;
  name!: string;

  static override relationMappings = defineRelations(() => ({
    directedMovies: {
      relation: Model.HasManyRelation,
      modelClass: Movie,
      join: { from: 'people.id', to: 'movies.directorId' },
    },
    mentor: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'people.mentorId', to: 'people.id' },
    },
    actedIn: {
      relation: Model.ManyToManyRelation,
      modelClass: () => Movie,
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
    },
  }));
}

export async function inferredRelations() {
  const person = Person.fromJson({ name: 'Ada Brook' });

  expectType<Movie[] | undefined>()(person.directedMovies);
  expectType<Person | null | undefined>()(person.mentor);
  expectType<(Movie & { characterName: MovieActor['characterName'] })[] | undefined>()(
    person.actedIn,
  );
  expectType<ModelRow<Movie>[]>()(await Person.relatedQuery('directedMovies').for(1));
}

export async function loadedRelations() {
  const director = await Person.query()
    .withGraphFetched('[directedMovies.director, mentor]')
    .findById(1)
    .throwIfNotFound();

  expectType<ModelRow<Person> | null>()(director.directedMovies[0].director);
  expectType<ModelRow<Person> | null>()(director.mentor);
  // @ts-expect-error: the query didn't load `actedIn`.
  director.actedIn;
}

// Relations that lead back to the model work too.
interface Person extends RelationsOf<typeof Person> {}
interface Movie extends RelationsOf<typeof Movie> {}

type PersonModel = ModelInstance<typeof Person>;

export function relationsGuide() {
  const person: PersonModel = new Person();
  expectType<ModelInstance<typeof Movie>[] | undefined>()(person.directedMovies);

  const newPerson = new Person();
  expectType<Movie[] | undefined>()(newPerson.directedMovies);
  expectType<Person | null | undefined>()(newPerson.mentor);
  expectType<Person | null | undefined>()(newPerson.directedMovies?.[0].director);

  const studio = new Studio();
  expectType<Movie[] | undefined>()(studio.movies);
}
