'use strict';

const express = require('express');
const movies = require('../services/movies');
const { intParam, paging, stringParam } = require('../services/params');
const { HttpError } = require('../errors');
const { body } = require('./body');

const moviesRouter = express.Router();

// GET /movies?title=night&actor=ann&from=1990&to=2000&page=1&pageSize=20
moviesRouter.get('/', async (req, res) => {
  const { page, pageSize } = paging(req.query);

  res.json(
    await movies.listMovies({
      page,
      pageSize,
      title: stringParam(req.query.title, 'title'),
      actor: stringParam(req.query.actor, 'actor'),
      from: req.query.from === undefined ? undefined : intParam(req.query.from, 'from'),
      to: req.query.to === undefined ? undefined : intParam(req.query.to, 'to'),
    }),
  );
});

// GET /movies/top?limit=10&minReviews=2
moviesRouter.get('/top', async (req, res) => {
  res.json(
    await movies.topRated({
      limit: intParam(req.query.limit, 'limit', { fallback: 10, min: 1, max: 100 }),
      minReviews: intParam(req.query.minReviews, 'minReviews', { fallback: 1, min: 1 }),
    }),
  );
});

moviesRouter.get('/:id', async (req, res) => {
  res.json(await movies.getMovie(intParam(req.params.id, 'id')));
});

moviesRouter.post('/', async (req, res) => {
  res.status(201).json(await movies.createMovie(body(req)));
});

moviesRouter.patch('/:id', async (req, res) => {
  res.json(await movies.patchMovie(intParam(req.params.id, 'id'), body(req)));
});

// PUT /movies/:id/actors with [{ "id": 3, "characterName": "Ann", "billingOrder": 1 }]
moviesRouter.put('/:id/actors', async (req, res) => {
  if (!Array.isArray(req.body)) {
    throw new HttpError(400, 'The body must be an array of actors');
  }

  res.json(await movies.replaceCast(intParam(req.params.id, 'id'), req.body));
});

moviesRouter.delete('/:id', async (req, res) => {
  await movies.deleteMovie(intParam(req.params.id, 'id'));
  res.status(204).end();
});

moviesRouter.post('/:id/reviews', async (req, res) => {
  res.status(201).json(await movies.addReview(intParam(req.params.id, 'id'), body(req)));
});

module.exports = { moviesRouter };
