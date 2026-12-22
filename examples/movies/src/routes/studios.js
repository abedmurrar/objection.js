'use strict';

const express = require('express');
const studios = require('../services/studios');

const studiosRouter = express.Router();

studiosRouter.get('/', async (req, res) => {
  res.json(await studios.listStudios());
});

module.exports = { studiosRouter };
