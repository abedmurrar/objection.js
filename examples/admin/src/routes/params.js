'use strict';

const { HttpError } = require('../errors');

function id(value) {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 1) {
    throw new HttpError(400, 'The id must be a positive integer');
  }

  return number;
}

// 204 when the query changed a row, 404 when it found none.
function sendCount(res, count) {
  if (count === 0) {
    throw new HttpError(404, 'Not found');
  }

  res.status(204).end();
}

module.exports = { id, sendCount };
