// The compile errors shown in doc/fork/typescript.md. See scripts/typings-errors.js.
import {
  type AnyQueryBuilder,
  defineRelations,
  fn,
  type Loaded,
  Model,
  type ModelInstance,
  type QueryBuilder,
} from '../../';

class Person extends Model {
  static tableName = 'people';

  id!: number;
  name!: string;
  contact!: { email: string; phone: string } | null;

  static relationMappings = defineRelations(() => ({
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
    producedMovies: {
      relation: Model.ManyToManyRelation,
      modelClass: () => Movie,
      join: {
        from: 'people.id',
        through: {
          modelClass: MovieProducer,
          from: 'movie_producers.personId',
          to: 'movie_producers.movieId',
          extra: ['credit'],
        },
        to: 'movies.id',
      },
    },
  }));
}

class Movie extends Model {
  static tableName = 'movies';

  id!: number;
  title!: string;

  static relationMappings = defineRelations(() => ({
    reviews: {
      relation: Model.HasManyRelation,
      modelClass: Review,
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
  }));
}

class Review extends Model {
  static tableName = 'reviews';

  id!: number;
  score!: number;
  createdAt!: Date;
}

class MovieProducer extends Model {
  static tableName = 'movie_producers';

  credit!: 'producer' | 'executive producer';
}

type PersonModel = ModelInstance<typeof Person>;
type PersonWithCareer = Loaded<PersonModel, '[directedMovies.reviews, mentor]'>;

function reviewScores(person: PersonWithCareer): number[] {
  return person.directedMovies.flatMap((movie) => movie.reviews.map((review) => review.score));
}

function byName(query: AnyQueryBuilder<Person>, name: string) {
  query.where('name', name);
}

export async function relations() {
  const movies = await Person.relatedQuery('producedMovies').for(1);
  // @error: and '"executive produser"' have no overlap.
  movies.filter((movie) => movie.credit === 'executive produser');

  // @error: not assignable to parameter of type 'UnknownRelationName'.
  Person.relatedQuery('directedMovie');

  const person = await Person.query().findById(1).throwIfNotFound();
  // @error: Property 'directedMovies' does not exist on type 'Row<Person & InferredRelationProps<typeof Person, Person>>'.
  person.directedMovies;

  const withMovies = await Person.query().withGraphFetched('[directedMovies, mentor]').findById(1);
  // @error: Property 'producedMovies' does not exist on type
  withMovies?.producedMovies;

  const withMoviesOnly = await Person.query().withGraphFetched('directedMovies');
  // @error: Property 'mentor' is missing in type
  withMoviesOnly.map(reviewScores);
}

export async function conditionalLoading(includeMovies: boolean) {
  const query = Person.query();

  if (includeMovies) {
    query.withGraphFetched('directedMovies');
  }

  const people = await query;
  // @error: Property 'directedMovies' does not exist on type
  people[0].directedMovies;

  const typed: QueryBuilder<PersonModel> = Person.query();
  typed.withGraphFetched('directedMovies');
  (await typed)[0].directedMovies;
}

export async function jsonPatches() {
  // @error: ''name:a'' does not exist in type
  await Person.query().patch({ 'name:a': 1 });
  // @error: ''contact:email'' does not exist in type
  await Person.query().insert({ 'contact:email': 'x' });
}

export async function typedFn() {
  // @error: Argument of type '"30"' is not assignable to parameter of type 'number | FnExpression | null'.
  fn.timestampDiff('day', Review.ref('createdAt'), fn.now()).gt('30');

  await Person.query().findById(1).modify(byName, 'Ada Brook');
  // @error: No overload matches this call.
  await Person.query().modify(byName, 1);
}
