// Not run: `npm run typecheck` compiles it. Each `@ts-expect-error` line must
// be a type error, or the check fails. These are the mistakes the types of
// @abedmurrar/objection catch in this app, before any query runs.
import { Movie, Person } from '../src/models/index.ts';
import { filmography, getPerson } from '../src/services/people.ts';
import { getMovie, listMovies } from '../src/services/movies.ts';

export async function checks() {
  // A relation name with a typo, in a graph, in relatedQuery(), in a joined graph.
  // @ts-expect-error Unknown relation "directr"
  await Movie.query().withGraphFetched('[directr, actors]');
  // @ts-expect-error Unknown relation "review"
  await Movie.relatedQuery('review').for(1);
  // @ts-expect-error Unknown relation "acted"
  await Person.query().withGraphJoined('acted');

  // A modifier name with a typo, and a modifier argument of the wrong type.
  // @ts-expect-error Unknown modifier "sumary"
  await Movie.query().modify('sumary');
  // @ts-expect-error `from` is a number
  await Movie.query().modify('releasedBetween', '2020');

  // A column that the model doesn't have.
  // @ts-expect-error not a column of Movie
  Movie.ref('titel');

  // A loaded graph has the relations it loaded, with their types.
  const movie = await getMovie(1);
  const directorName: string | undefined = movie.director?.name;
  const firstRole: string | null | undefined = movie.actors[0]?.characterName;
  const firstScore: number | undefined = movie.reviews[0]?.score;
  // @ts-expect-error a Movie has no `studio` relation in this app
  movie.studio;

  // A query result has only the relations that the query loaded.
  const person = await Person.query().findById(1).throwIfNotFound();
  // @ts-expect-error `directedMovies` wasn't loaded
  person.directedMovies.length;
  // So filmography(), which needs both relations, takes only a person who has them.
  // @ts-expect-error `person` doesn't have `directedMovies` and `actedIn`
  filmography(person);
  filmography(await getPerson(1));

  // The rows of the list have the columns that `castTo<>()` names.
  const { results, total } = await listMovies({ page: 1, pageSize: 5 });
  const average: number | null | undefined = results[0]?.averageScore;
  const count: number = total;
  // @ts-expect-error the list doesn't select `metadata`
  results[0]?.metadata;

  // Patches are checked against the columns and their types.
  // @ts-expect-error `releaseYear` is a number
  await Movie.query().findById(1).patch({ releaseYear: '2024' });

  return { directorName, firstRole, firstScore, average, count };
}
