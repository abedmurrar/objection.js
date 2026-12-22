'use strict';

const {
  ValidationError,
  NotFoundError,
  UniqueViolationError,
  ForeignKeyViolationError,
  NotNullViolationError,
  CheckViolationError,
  DataError,
} = require('@abedmurrar/objection');

// An error with an HTTP status, for the checks the services make themselves.
class HttpError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

// Turns the errors of objection and of the database into responses. Anything
// else is a 500 whose details stay in the log, not in the response.
function errorHandler(err, req, res, _next) {
  const { status, body } = toResponse(err);

  if (status >= 500) {
    console.error(err);
  }

  res.status(status).json(body);
}

function toResponse(err) {
  if (err instanceof HttpError) {
    return { status: err.status, body: { error: err.message, data: err.data } };
  }

  if (err instanceof ValidationError) {
    // `err.data` has the failed properties and why, by property name.
    return { status: 400, body: { error: 'Invalid input', data: err.data } };
  }

  if (err instanceof NotFoundError) {
    return { status: 404, body: { error: 'Not found' } };
  }

  if (err instanceof UniqueViolationError) {
    return { status: 409, body: { error: 'Already exists', data: { columns: err.columns } } };
  }

  if (err instanceof ForeignKeyViolationError) {
    return { status: 422, body: { error: 'Refers to a row that does not exist' } };
  }

  if (
    err instanceof NotNullViolationError ||
    err instanceof CheckViolationError ||
    err instanceof DataError
  ) {
    return { status: 400, body: { error: 'Invalid input' } };
  }

  // A body that isn't valid JSON, from express.json().
  if (err.type === 'entity.parse.failed') {
    return { status: 400, body: { error: 'Invalid JSON' } };
  }

  return { status: 500, body: { error: 'Internal error' } };
}

module.exports = { HttpError, errorHandler };
