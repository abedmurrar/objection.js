import type { ModelInstance, PartialModelGraph, PartialModelObject } from 'objection';
import Person from './models/Person';
import Movie from './models/Movie';
import type Review from './models/Review';
import type KoaRouter from '@koa/router';

// TypeScript doesn't know the type of the request body (`ctx.request.body` is
// `unknown`), so the routes cast it. objection validates it against the
// `jsonSchema` of the models before anything is written.

// `?select=id,name` or `?select=id&select=name`.
function columnsOf(select: string | string[]): string[] {
  return (Array.isArray(select) ? select : [select])
    .flatMap((it) => it.split(','))
    .map((it) => it.trim())
    .filter(Boolean);
}

export default (router: KoaRouter) => {
  /**
   * Create a new Person.
   *
   * Because we use `insertGraph` you can pass relations with the person and they
   * also get inserted and related to the person. If all you want to do is insert
   * a single person, `insertGraph` and `allowGraph` can be replaced by
   * `insert(ctx.request.body)`.
   */
  router.post('/people', async (ctx) => {
    // insertGraph can run multiple queries. It's a good idea to
    // run it inside a transaction.
    const insertedGraph = await Person.transaction(async (trx) => {
      const insertedGraph = await Person.query(trx)
        // For security reasons, limit the relations that can be inserted.
        // The object notation of '[directedMovies.reviews, actedIn, mentees, mentor]'.
        // Both notations work in every method that takes a relation expression.
        .allowGraph({
          directedMovies: { reviews: true },
          actedIn: true,
          mentees: true,
          mentor: true,
        })
        .insertGraph(ctx.request.body as PartialModelGraph<ModelInstance<typeof Person>>);

      return insertedGraph;
    });

    ctx.body = insertedGraph;
  });

  /**
   * Fetch multiple People.
   *
   * The result can be filtered using various query parameters:
   *
   *  select:          a list of fields to select for the People
   *  name:            fuzzy search by name
   *  isDirector:      only select People that have directed one or more movies
   *  isActor:         only select People that are actors in one or more movies
   *  withGraph:       return a graph of relations with the results
   *  orderBy:         sort the result using this field.
   *
   *  withMovieCount:  return People with a `movieCount` column that holds the
   *                   number of movies the person has directed.
   *
   *  withRoleCount:   return People with a `roleCount` column that holds the
   *                   number of movies the person has acted in.
   */
  router.get('/people', async (ctx) => {
    const query = Person.query();

    if (ctx.query.select) {
      query.select(columnsOf(ctx.query.select));
    }

    if (ctx.query.name) {
      // The fuzzy name search has been defined as a reusable
      // modifier. See the Person model.
      query.modify('searchByName', takeFirst(ctx.query.name));
    }

    if (ctx.query.isDirector) {
      query.whereExists(Person.relatedQuery('directedMovies'));
    }

    if (ctx.query.isActor) {
      query.whereExists(Person.relatedQuery('actedIn'));
    }

    if (ctx.query.withGraph) {
      query
        // For security reasons, limit the relations that can be fetched.
        .allowGraph('[directedMovies.[reviews, actors], mentor, mentees.actedIn, actedIn.actors]')
        .withGraphFetched(ctx.query.withGraph);
    }

    if (ctx.query.orderBy) {
      query.orderBy(takeFirst(ctx.query.orderBy));
    }

    if (ctx.query.withMovieCount) {
      query.select(Person.relatedQuery('directedMovies').count().as('movieCount'));
    }

    if (ctx.query.withRoleCount) {
      query.select(Person.relatedQuery('actedIn').count().as('roleCount'));
    }

    // You can uncomment the next line to see the SQL that gets executed.
    // query.debug();

    ctx.body = await query;
  });

  /**
   * Update a single Person.
   */
  router.patch('/people/:id', async (ctx) => {
    const numUpdated = await Person.query()
      .findById(ctx.params.id)
      .patch(ctx.request.body as PartialModelObject<Person>);

    ctx.body = {
      success: numUpdated == 1,
    };
  });

  /**
   * Delete a person.
   */
  router.delete('/people/:id', async (ctx) => {
    const numDeleted = await Person.query().findById(ctx.params.id).delete();

    ctx.body = {
      success: numDeleted == 1,
    };
  });

  /**
   * Insert a new mentee for a person.
   */
  router.post('/people/:id/mentees', async (ctx) => {
    const personId = parseInt(ctx.params.id, 10);

    const mentee = await Person.relatedQuery('mentees')
      .for(personId)
      .insert(ctx.request.body as PartialModelObject<Person>);

    ctx.body = mentee;
  });

  /**
   * Get a Person's mentees.
   *
   * The result can be filtered using various query parameters:
   *
   *  select:          a list of fields to select for the mentees
   *  name:            fuzzy search by name
   *
   *  actorInMovie:    only return mentees that are actors in this movie.
   *                   Provide the title of the movie.
   */
  router.get('/people/:id/mentees', async (ctx) => {
    const query = Person.relatedQuery('mentees').for(ctx.params.id);

    if (ctx.query.select) {
      query.select(columnsOf(ctx.query.select));
    }

    if (ctx.query.name) {
      // The fuzzy name search has been defined as a reusable
      // modifier. See the Person model.
      query.modify('searchByName', takeFirst(ctx.query.name));
    }

    if (ctx.query.actorInMovie) {
      // Here's an example of a more complex query. We only select mentees
      // that are actors in the movie with title `ctx.query.actorInMovie`.
      // We could also achieve this using joins, but subqueries are often
      // easier to deal with than joins since they don't interfere with
      // the rest of the query.
      const movieSubquery = Person.relatedQuery('actedIn').where('title', ctx.query.actorInMovie);

      query.whereExists(movieSubquery);
    }

    ctx.body = await query;
  });

  /**
   * Insert a new review for a Movie.
   */
  router.post('/movies/:id/reviews', async (ctx) => {
    const movieId = parseInt(ctx.params.id, 10);

    const review = await Movie.relatedQuery('reviews')
      .for(movieId)
      .insert(ctx.request.body as PartialModelObject<Review>);

    ctx.body = review;
  });

  /**
   * Get a Movie's reviews.
   *
   * The result can be filtered using the following query parameters:
   *
   *  minScore:   only return reviews with at least this score
   */
  router.get('/movies/:id/reviews', async (ctx) => {
    const query = Movie.relatedQuery('reviews').for(ctx.params.id);

    if (ctx.query.minScore) {
      query.where('score', '>=', takeFirst(ctx.query.minScore));
    }

    const reviews = await query;
    ctx.body = reviews;
  });

  /**
   * Insert a new movie.
   */
  router.post('/movies', async (ctx) => {
    const movie = await Movie.query().insert(ctx.request.body as PartialModelObject<Movie>);
    ctx.body = movie;
  });

  /**
   * Add existing Person as an actor to a movie. The body can name the
   * character the person plays: `{ "characterName": "Jonah" }`. It's written
   * to the `movie_actors` join table, as it's an `extra` of the relation.
   */
  router.post('/movies/:movieId/actors/:personId', async (ctx) => {
    const { characterName } = ctx.request.body as { characterName?: string };

    const numRelated = await Movie.relatedQuery('actors')
      .for(ctx.params.movieId)
      .relate({ id: parseInt(ctx.params.personId, 10), characterName });

    ctx.body = {
      success: numRelated === 1,
    };
  });

  /**
   * Remove a connection between a movie and an actor. Doesn't delete
   * the movie or the actor. Just removes their connection.
   */
  router.delete('/movies/:movieId/actors/:personId', async (ctx) => {
    const numUnrelated = await Movie.relatedQuery('actors')
      .for(ctx.params.movieId)
      .unrelate()
      .where('people.id', ctx.params.personId);

    ctx.body = {
      success: numUnrelated === 1,
    };
  });

  /**
   * Get Movie's actors, with the `characterName` of each.
   */
  router.get('/movies/:id/actors', async (ctx) => {
    const actors = await Movie.relatedQuery('actors').for(ctx.params.id);
    ctx.body = actors;
  });
};

function takeFirst(item: string | string[]): string {
  return Array.isArray(item) ? item[0] : item;
}
