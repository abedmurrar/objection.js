'use strict';

const express = require('express');
const { moviesRouter } = require('./routes/movies');
const { peopleRouter } = require('./routes/people');
const { studiosRouter } = require('./routes/studios');
const { errorHandler } = require('./errors');

// The app without a server, so that tests can start it on any port.
function createApp() {
  const app = express();

  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (req, res) => {
    res.json({ ok: true });
  });

  app.use('/movies', moviesRouter);
  app.use('/people', peopleRouter);
  app.use('/studios', studiosRouter);

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Express 5 passes the errors of async handlers here.
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
