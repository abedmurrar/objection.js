'use strict';

const express = require('express');
const people = require('../services/people');
const { intParam, paging, stringParam } = require('../services/params');
const { body } = require('./body');

const peopleRouter = express.Router();

// GET /people?name=ann&page=1&pageSize=20
peopleRouter.get('/', async (req, res) => {
  const { page, pageSize } = paging(req.query);
  res.json(await people.listPeople({ page, pageSize, name: stringParam(req.query.name, 'name') }));
});

peopleRouter.get('/:id', async (req, res) => {
  res.json(await people.getPerson(intParam(req.params.id, 'id')));
});

peopleRouter.get('/:id/movies', async (req, res) => {
  res.json(await people.filmography(intParam(req.params.id, 'id')));
});

peopleRouter.post('/', async (req, res) => {
  res.status(201).json(await people.createPerson(body(req)));
});

module.exports = { peopleRouter };
