// The examples of doc/fork/typescript.md. They must keep compiling.
import {
  type AnyQueryBuilder,
  type CaseBuilder,
  defineRelations,
  fn,
  type FunctionBuilder,
  type Loaded,
  Model,
  type ModelInstance,
  type ModelRow,
  type QueryBuilder,
  type ReferenceBuilder,
} from '../../../';
import { expectType } from '../_utils/expect';

class Person extends Model {
  static tableName = 'people';

  id!: number;
  name!: string;
  mentorId!: number | null;
  contact!: { email: string; phone: string } | null;
  awards!: string[];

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
  releaseYear!: number | null;
  directorId!: number | null;

  static relationMappings = defineRelations(() => ({
    director: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'movies.directorId', to: 'people.id' },
    },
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
  movieId!: number;
  score!: number;
  body!: string | null;
  createdAt!: Date;
}

class MovieProducer extends Model {
  static tableName = 'movie_producers';

  personId!: number;
  movieId!: number;
  credit!: 'producer' | 'executive producer';
}

// The types the comments of the page refer to.
type PersonModel = ModelInstance<typeof Person>;
type MovieModel = ModelInstance<typeof Movie>;
type PersonRow = ModelRow<PersonModel>;
type MovieRow = ModelRow<MovieModel>;
type ReviewRow = ModelRow<Review>;

// Relations inferred from `relationMappings`.
export function inferred() {
  const person = Person.fromJson({ name: 'Ada Brook' });

  expectType<MovieModel[] | undefined>()(person.directedMovies);
  expectType<PersonModel | null | undefined>()(person.mentor);
  expectType<(MovieModel & { credit: MovieProducer['credit'] })[] | undefined>()(
    person.producedMovies,
  );

  const created: PersonModel = new Person();
  expectType<MovieModel[] | undefined>()(created.directedMovies);
}

export async function extraColumns() {
  const movies = await Person.relatedQuery('producedMovies').for(1);
  expectType<(MovieRow & { credit: 'producer' | 'executive producer' })[]>()(movies);

  const executive = movies.filter((movie) => movie.credit === 'executive producer');
  expectType<string[]>()(executive.map((movie) => movie.title));
}

// Checked relation names in `relatedQuery()`.
export async function relatedQueries(relationName: string) {
  const recent = await Person.relatedQuery('directedMovies').for([1, 2]).where('releaseYear', 2024);
  expectType<MovieRow[]>()(recent);

  const person = await Person.query().findById(1).throwIfNotFound();

  const mentor = await person.$relatedQuery('mentor');
  expectType<PersonRow | undefined>()(mentor);

  const surelyMentor = await person.$relatedQuery('mentor').throwIfNotFound();
  expectType<PersonRow>()(surelyMentor);

  const related = await person.$relatedQuery<Movie>(relationName);
  expectType<ModelRow<Movie>[]>()(related);
}

// Results only contain the relations the query loaded.
function greet(person: Person) {
  return `Hello, ${person.name}`;
}

export async function rows() {
  const person = await Person.query().findById(1).throwIfNotFound();
  expectType<PersonRow>()(person);
  expectType<string>()(greet(person));
}

// Graph methods add what they load.
export async function graphs() {
  const person = await Person.query().findById(1).throwIfNotFound();

  const withMovies = await Person.query()
    .withGraphFetched('[directedMovies.director, mentor]')
    .findById(1)
    .throwIfNotFound();

  expectType<PersonRow | null>()(withMovies.directedMovies[0].director);
  expectType<PersonRow | null>()(withMovies.mentor);

  const fetched = await person.$fetchGraph('directedMovies');
  expectType<MovieRow[]>()(fetched.directedMovies);
}

async function findWithMovies(
  id: number,
): Promise<Loaded<PersonModel, 'directedMovies.reviews'> | undefined> {
  return Person.query().findById(id).withGraphFetched('directedMovies.reviews');
}

type PersonWithCareer = Loaded<PersonModel, '[directedMovies.reviews, mentor]'>;

function reviewScores(person: PersonWithCareer): number[] {
  return person.directedMovies.flatMap((movie) => movie.reviews.map((review) => review.score));
}

function mentorName(person: PersonWithCareer): string | undefined {
  return person.mentor?.name;
}

export async function loaded() {
  const found = await findWithMovies(1);
  expectType<ReviewRow[] | undefined>()(found?.directedMovies[0].reviews);

  const people = await Person.query().withGraphFetched('[directedMovies.reviews, mentor]');
  expectType<number[][]>()(people.map(reviewScores));
  expectType<(string | undefined)[]>()(people.map(mentorName));
}

export async function modifyGraph() {
  const directors = await Person.query()
    .withGraphFetched('directedMovies.reviews')
    .modifyGraph('directedMovies', (query) => query.where('releaseYear', 2024).orderBy('title'))
    .modifyGraph('directedMovies.reviews', (query) => query.select('id', 'score'));

  expectType<ReviewRow[]>()(directors[0].directedMovies[0].reviews);

  const recentDirectors = await Person.query()
    .withGraphJoined('directedMovies')
    .where('directedMovies.releaseYear', 2024)
    .orderBy('people.id');

  expectType<MovieRow[]>()(recentDirectors[0].directedMovies);
}

export async function conditionalLoading(includeMovies: boolean) {
  const query: QueryBuilder<PersonModel> = Person.query();

  if (includeMovies) {
    query.withGraphFetched('directedMovies');
  }

  const people = await query;
  expectType<MovieModel[] | undefined>()(people[0].directedMovies);
}

// `Model.ref()` checks columns.
export async function refs() {
  expectType<ReferenceBuilder<string>>()(Person.ref('name'));
  expectType<ReferenceBuilder<number | null>>()(Person.ref('contact:phone').castInt());

  await Person.query()
    .select('id', Person.ref('contact:email').castText().as('email'))
    .where(Person.ref('contact:email').castText(), 'ada@example.com')
    .orderBy(Person.ref('name'));

  Person.ref<'legacy_column'>('legacy_column');
}

// JSON field expressions in patches.
export async function jsonPatches() {
  await Person.query().patch({ 'contact:email': 'ada@example.com' });
  await Person.query().findById(1).patch({ 'awards:[0]': 'Best Director' });
}

// Typed `fn` and `ref`.
export async function typedFn(ids: number[]) {
  expectType<FunctionBuilder<string | null>>()(fn.dateFormat(Review.ref('createdAt'), '%Y-%m'));
  expectType<FunctionBuilder<number | null>>()(
    fn.timestampDiff('day', Review.ref('createdAt'), fn.now()),
  );

  fn.timestampDiff('day', Review.ref('createdAt'), fn.now()).gt(30);

  expectType<FunctionBuilder<'featured' | 'regular'>>()(
    fn.case().when(Movie.ref('id').in(ids), 'featured').else('regular'),
  );
  const withoutElse = fn.case().when(Movie.ref('id').in(ids), 'featured');
  expectType<CaseBuilder<'featured'>>()(withoutElse);
  const asFunction: FunctionBuilder<'featured' | null> = withoutElse;

  // select() doesn't change the result type.
  const months = await Review.query().select(
    fn.dateFormat(Review.ref('createdAt'), '%Y-%m').as('month'),
  );
  expectType<ModelRow<Review>[]>()(months);
}

// `runAfter()` and `castTo<T>()` set the result type.
type Row = { id: number; name: string };
type DirectorCount = { directorId: number | null; count: number | string };

export async function resultTypes() {
  const names = await Person.query().runAfter((people) => people.map((it) => it.name));
  expectType<string[]>()(names);

  const row = await Person.query().castTo<Row[]>().first();
  expectType<Row | undefined>()(row);

  const counts = await Movie.query()
    .select('directorId')
    .count('* as count')
    .groupBy('directorId')
    .orderBy('count', 'desc')
    .castTo<DirectorCount[]>();
  expectType<DirectorCount[]>()(counts);

  const busiest = await Movie.query()
    .select('directorId')
    .count('* as count')
    .groupBy('directorId')
    .orderBy('count', 'desc')
    .castTo<DirectorCount[]>()
    .first();
  expectType<DirectorCount | undefined>()(busiest);
}

// `AnyQueryBuilder<M>`.
export function byName(query: AnyQueryBuilder<Person>, name: string) {
  query.where('name', name);
}

function paginate<QB extends AnyQueryBuilder>(query: QB, page: number): QB {
  return query.limit(10).offset(page * 10);
}

export async function anyQueryBuilder() {
  await Person.query().findById(1).modify(byName, 'Ada Brook');

  const third = await paginate(Person.query().orderBy('id'), 2);
  expectType<PersonRow[]>()(third);
}

// "How long the type check takes": a query of a model is one of its base class.
class Animal extends Model {
  name!: string;
}

class Dog extends Animal {
  breed!: string;
}

function animalsByName(query: QueryBuilder<Animal>, name: string) {
  return query.where('name', name);
}

export async function queriesOfABaseClass() {
  const dogs = await animalsByName(Dog.query(), 'Rex');
  expectType<Animal[]>()(dogs);
}
