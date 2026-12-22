'use strict';

const { HttpError } = require('../errors');

// An integer from a query string or a route parameter, or `fallback` when it's
// missing. Anything else than digits is a 400, never part of the SQL.
function intParam(value, name, { fallback, min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value === '') {
    if (fallback === undefined) {
      throw new HttpError(400, `${name} is required`);
    }

    return fallback;
  }

  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new HttpError(400, `${name} must be an integer`);
  }

  const number = Number(value);

  if (number < min || number > max) {
    throw new HttpError(400, `${name} must be between ${min} and ${max}`);
  }

  return number;
}

// `?page=1&pageSize=20`: pages start at 1, as in most APIs, and objection's
// `page()` starts at 0.
function paging(query) {
  return {
    page: intParam(query.page, 'page', { fallback: 1, min: 1 }) - 1,
    pageSize: intParam(query.pageSize, 'pageSize', { fallback: 20, min: 1, max: 100 }),
  };
}

function stringParam(value, name, { maxLength = 100 } = {}) {
  if (value === undefined || value === '') {
    return undefined;
  }

  if (typeof value !== 'string' || value.length > maxLength) {
    throw new HttpError(400, `${name} must be a string of at most ${maxLength} characters`);
  }

  return value;
}

module.exports = { intParam, paging, stringParam };
