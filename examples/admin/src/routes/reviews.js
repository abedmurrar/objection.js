'use strict';

const express = require('express');
const { Review } = require('../models');
const { id, sendCount } = require('./params');

const reviewsRouter = express.Router();

// Hides a review: it leaves every find, the movie's `reviews` too.
reviewsRouter.delete('/:id', async (req, res) => {
  sendCount(res, await Review.query().deleteById(id(req.params.id)));
});

reviewsRouter.post('/:id/restore', async (req, res) => {
  sendCount(res, await Review.query().onlyDeleted().findById(id(req.params.id)).restore());
});

// Deletes the row for real, as when its author asks for their data to be
// erased: hiding it isn't enough then.
reviewsRouter.delete('/:id/erase', async (req, res) => {
  sendCount(res, await Review.query().withDeleted().findById(id(req.params.id)).hardDelete());
});

module.exports = { reviewsRouter };
