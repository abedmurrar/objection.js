'use strict';

const path = require('node:path');
const express = require('express');
const { moviesRouter } = require('./routes/movies');
const { reviewsRouter } = require('./routes/reviews');
const { errorHandler } = require('./errors');

// The app without a server, so that tests can start it on any port. There's
// no login here: put the admin routes behind yours.
function createApp() {
  const app = express();

  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/health', (req, res) => {
    res.json({ ok: true });
  });

  app.use('/api/movies', moviesRouter);
  app.use('/api/reviews', reviewsRouter);

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Express 5 passes the errors of async handlers here.
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
