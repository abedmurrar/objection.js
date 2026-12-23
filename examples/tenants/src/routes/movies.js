'use strict';

const express = require('express');
const movies = require('../services/movies');
const { requireTenant } = require('../auth');
const { HttpError } = require('../errors');
const { body } = require('./body');

const moviesRouter = express.Router();

// Every route here runs on the database of the tenant of the API key.
moviesRouter.use(requireTenant);

function id(value) {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 1) {
    throw new HttpError(400, 'The id must be a positive integer');
  }

  return number;
}

moviesRouter.get('/', async (req, res) => {
  res.json(await movies.listMovies(req.models));
});

moviesRouter.get('/:id', async (req, res) => {
  res.json(await movies.getMovie(req.models, id(req.params.id)));
});

// POST /movies {"title":"Salt Roads","actors":[{"id":1,"characterName":"Noor"},{"name":"Ida Brandt"}]}
moviesRouter.post('/', async (req, res) => {
  res.status(201).json(await movies.createMovie(req.models, body(req)));
});

moviesRouter.post('/:id/reviews', async (req, res) => {
  res.status(201).json(await movies.addReview(req.models, id(req.params.id), body(req)));
});

module.exports = { moviesRouter };
