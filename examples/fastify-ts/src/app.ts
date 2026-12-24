import Fastify, { type FastifyServerOptions } from 'fastify';
import { errorHandler } from './errors.ts';
import { movieRoutes } from './routes/movies.ts';
import { peopleRoutes } from './routes/people.ts';

// The app without a server, so that tests can call it with `inject()`.
export function buildApp(options: FastifyServerOptions = {}) {
  const app = Fastify({
    bodyLimit: 100 * 1024,
    // Fastify's validator removes the properties that a schema with
    // `additionalProperties: false` doesn't list. Here they're a 400: a
    // misspelled `?pagesize=20` shouldn't quietly give the default page size.
    ajv: { customOptions: { removeAdditional: false } },
    ...options,
  });

  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: 'Not found' }));

  app.get('/health', async () => ({ ok: true }));
  app.register(movieRoutes, { prefix: '/movies' });
  app.register(peopleRoutes, { prefix: '/people' });

  return app;
}
