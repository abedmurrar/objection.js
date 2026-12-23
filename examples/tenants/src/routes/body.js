'use strict';

const { HttpError } = require('../errors');

// The JSON body of a request, which must be an object, not an array or a
// string.
function body(req) {
  if (req.body === null || typeof req.body !== 'object' || Array.isArray(req.body)) {
    throw new HttpError(400, 'The body must be a JSON object');
  }

  return req.body;
}

module.exports = { body };
