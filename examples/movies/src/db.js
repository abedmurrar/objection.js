'use strict';

const knexFactory = require('knex');
const { Model } = require('@abedmurrar/objection');
const knexConfig = require('../knexfile');

// One knex instance, and so one connection pool, for the whole process. Every
// model uses it unless a query is given a transaction.
const knex = knexFactory(knexConfig);
Model.knex(knex);

module.exports = { knex };
