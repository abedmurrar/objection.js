import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import {
  CheckViolationError,
  DataError,
  ForeignKeyViolationError,
  NotFoundError,
  NotNullViolationError,
  UniqueViolationError,
  ValidationError,
} from '@abedmurrar/objection';

// Turns the errors of objection, of the database and of Fastify into
// responses. Fastify types the error as `unknown`: `instanceof` narrows it.
// Anything else is a 500 whose details stay in the log, not in the response.
export function errorHandler(error: unknown, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof ValidationError) {
    // `error.data` has the failed properties and why, by property name. A
    // graph that isn't allowed (`allowGraph()`) is a ValidationError too.
    return reply.code(400).send({ error: 'Invalid input', data: error.data });
  }

  if (error instanceof NotFoundError) {
    return reply.code(404).send({ error: 'Not found' });
  }

  if (error instanceof UniqueViolationError) {
    return reply.code(409).send({ error: 'Already exists', data: { columns: error.columns } });
  }

  if (error instanceof ForeignKeyViolationError) {
    return reply.code(422).send({ error: 'Refers to a row that does not exist' });
  }

  if (
    error instanceof NotNullViolationError ||
    error instanceof CheckViolationError ||
    error instanceof DataError
  ) {
    return reply.code(400).send({ error: 'Invalid input' });
  }

  // Fastify's own: a request that fails a route's schema (`validation`), a
  // body that isn't JSON, a body that's too large.
  if (isFastifyError(error) && error.statusCode !== undefined && error.statusCode < 500) {
    return reply.code(error.statusCode).send({ error: error.message });
  }

  request.log.error({ err: error }, 'unhandled error');
  return reply.code(500).send({ error: 'Internal error' });
}

function isFastifyError(error: unknown): error is FastifyError {
  return error instanceof Error && 'code' in error && typeof error.code === 'string';
}
