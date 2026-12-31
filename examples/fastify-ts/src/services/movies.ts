import type {
  Loaded,
  ModelInstance,
  ModelObject,
  PartialModelGraph,
  PartialModelObject,
  TransactionOrKnex,
} from '@abedmurrar/objection';
import { Movie, type Review } from '../models/index.ts';

// The model with the relations inferred from `relationMappings`. `Movie`
// itself has no relation properties: `Loaded<>` needs this type.
type MovieModel = ModelInstance<typeof Movie>;

// What a client may send in a graph: a movie with its cast and its director.
// Anything else, like reviews, is rejected before any SQL.
const WRITABLE_GRAPH = '[actors, director]';

// A movie with everything its page shows. A relation expression with a typo,
// like '[directr, actors]', doesn't compile.
const DETAIL_GRAPH = '[director, actors, reviews]';

export type MovieDetail = Loaded<MovieModel, typeof DETAIL_GRAPH>;

// A row of the list: the columns of the `summary` modifier and the two of
// `withScores`. `castTo<>()` says so: the types can't see what a select adds.
export type MovieSummary = Pick<ModelObject<Movie>, 'id' | 'title' | 'releaseYear'> & {
  averageScore: number | null;
  reviewCount: number;
};

export interface ListMoviesQuery {
  page: number;
  pageSize: number;
  title?: string;
  genre?: string;
  from?: number;
  to?: number;
}

// A page of movies with their scores, filtered by title, genre and release
// year. `page` starts at 1 here and at 0 in objection's `page()`.
export async function listMovies({ page, pageSize, title, genre, from, to }: ListMoviesQuery) {
  const query = Movie.query()
    .modify('summary')
    .modify('withScores')
    .modify('releasedBetween', from, to)
    .orderBy(Movie.ref('title'))
    .orderBy(Movie.ref('id'));

  if (title !== undefined) {
    // ILIKE: case-insensitive, on PostgreSQL. The value is bound, and the
    // wildcards of LIKE in it are escaped, so '%' finds a '%'.
    query.whereILike(Movie.ref('title'), `%${escapeLike(title)}%`);
  }

  if (genre !== undefined) {
    // `(metadata #> '{genres}') @> '["Drama"]'`, which the GIN index of the
    // migration serves: see the recipe Indexing PostgreSQL JSONB columns.
    query.whereJsonSupersetOf('metadata:genres', [genre]);
  }

  // `page()` runs the query and a count of all the rows it would find.
  return query.castTo<MovieSummary[]>().page(page - 1, pageSize);
}

// A movie with its director, cast and reviews: one query per relation.
export async function getMovie(id: number, trx?: TransactionOrKnex): Promise<MovieDetail> {
  return (
    Movie.query(trx)
      .findById(id)
      .withGraphFetched(DETAIL_GRAPH)
      // The newest reviews first.
      .modifyGraph('reviews', (query) => query.orderBy('createdAt', 'desc').orderBy('id', 'desc'))
      .throwIfNotFound()
  );
}

export type NewMovie = PartialModelGraph<MovieModel>;

// Creates a movie and its relations in one transaction. People with an `id`
// are related, not created: `{ id: 3, characterName: 'Ann' }` in `actors`
// adds person 3 to the cast. On PostgreSQL the inserts return the new ids
// with RETURNING, so there's no extra query per row.
export async function createMovie(graph: NewMovie): Promise<MovieDetail> {
  return Movie.transaction(async (trx) => {
    const movie = await Movie.query(trx)
      .allowGraph(WRITABLE_GRAPH)
      .insertGraph(graph, { relate: ['actors', 'director'] });

    return getMovie(movie.id, trx);
  });
}

// Changes the columns of a movie, and returns the changed row in the same
// statement: `UPDATE ... RETURNING *`. `patchAndFetchById()` would run an
// UPDATE and then a SELECT. The patch is validated against the parts of the
// schema it has, so it needs no `title`. An `id` in it would change the movie's.
export async function patchMovie(id: number, { id: _, ...patch }: PartialModelObject<Movie>) {
  return Movie.query().patch(patch).findById(id).returning('*').throwIfNotFound();
}

export async function deleteMovie(id: number): Promise<void> {
  // The cast and the reviews go with it: their foreign keys cascade.
  // throwIfNotFound() throws when the delete changed no row.
  await Movie.query().deleteById(id).throwIfNotFound();
}

export type NewReview = PartialModelObject<Review>;

// Adds a review to a movie. `relatedQuery().for()` sets `movieId`, and a
// movie that doesn't exist fails on the foreign key. `returning('*')` gives
// the row with the `createdAt` that the database set.
export async function addReview(movieId: number, review: NewReview) {
  return Movie.relatedQuery('reviews').for(movieId).insert(review).returning('*');
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}
