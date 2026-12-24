import type { FastifyPluginAsync } from 'fastify';
import * as movies from '../services/movies.ts';
import { idParams, objectBody, type IdParams } from './schemas.ts';

const listQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    page: { type: 'integer', minimum: 1, default: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
    title: { type: 'string', minLength: 1, maxLength: 100 },
    genre: { type: 'string', minLength: 1, maxLength: 50 },
    from: { type: 'integer' },
    to: { type: 'integer' },
  },
} as const;

// `/movies`. The type arguments of each route type `request.params`,
// `request.query` and `request.body`; the schemas make them true.
export const movieRoutes: FastifyPluginAsync = async (app) => {
  // GET /movies?title=night&genre=Drama&from=2015&to=2025&page=1&pageSize=20
  app.get<{ Querystring: movies.ListMoviesQuery }>(
    '/',
    { schema: { querystring: listQuery } },
    async (request) => movies.listMovies(request.query),
  );

  app.get<{ Params: IdParams }>('/:id', { schema: { params: idParams } }, async (request) =>
    movies.getMovie(request.params.id),
  );

  // POST /movies with { "title": "...", "director": { "id": 1 },
  // "actors": [{ "id": 4, "characterName": "Mara", "billingOrder": 1 }] }
  app.post<{ Body: movies.NewMovie }>(
    '/',
    { schema: { body: objectBody } },
    async (request, reply) => {
      reply.code(201);
      return movies.createMovie(request.body);
    },
  );

  app.patch<{ Params: IdParams; Body: movies.NewMovie }>(
    '/:id',
    { schema: { params: idParams, body: objectBody } },
    async (request) => movies.patchMovie(request.params.id, request.body),
  );

  app.delete<{ Params: IdParams }>(
    '/:id',
    { schema: { params: idParams } },
    async (request, reply) => {
      await movies.deleteMovie(request.params.id);
      return reply.code(204).send();
    },
  );

  app.post<{ Params: IdParams; Body: movies.NewReview }>(
    '/:id/reviews',
    { schema: { params: idParams, body: objectBody } },
    async (request, reply) => {
      reply.code(201);
      return movies.addReview(request.params.id, request.body);
    },
  );
};
