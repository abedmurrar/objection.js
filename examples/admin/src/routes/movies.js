'use strict';

const express = require('express');
const { Movie } = require('../models');
const { id, sendCount } = require('./params');

const moviesRouter = express.Router();

// The rows of the table, in the reply that DataTables expects. The request
// that DataTables sends picks the page, the order and the search; the model's
// options decide which columns it may use. Deleted movies are left out.
moviesRouter.get('/', async (req, res) => {
  res.json(await Movie.query().dataTable(req.query));
});

// The same table for the deleted movies only.
moviesRouter.get('/deleted', async (req, res) => {
  res.json(await Movie.query().onlyDeleted().dataTable(req.query));
});

// A movie with its director and its reviews, without the deleted reviews.
moviesRouter.get('/:id', async (req, res) => {
  res.json(
    await Movie.query()
      .findById(id(req.params.id))
      .select('id', 'title', 'genre', 'releaseYear', 'directorId')
      .withGraphFetched('[director, reviews]')
      .throwIfNotFound(),
  );
});

// Sets deletedAt. The movie leaves the table, and its row stays.
moviesRouter.delete('/:id', async (req, res) => {
  sendCount(res, await Movie.query().deleteById(id(req.params.id)));
});

moviesRouter.post('/:id/restore', async (req, res) => {
  sendCount(res, await Movie.query().onlyDeleted().findById(id(req.params.id)).restore());
});

module.exports = { moviesRouter };
