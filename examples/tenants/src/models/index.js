'use strict';

const { Movie } = require('./Movie');
const { Person } = require('./Person');
const { Review } = require('./Review');
const { Tenant } = require('./Tenant');

// The models of a tenant's database, bound to its knex instance or to a
// transaction. `bindKnex()` makes a subclass once for each class and knex
// instance, and returns the same one after that, so this is cheap to call on
// every request.
function bindModels(knex) {
  return {
    Movie: Movie.bindKnex(knex),
    Person: Person.bindKnex(knex),
    Review: Review.bindKnex(knex),
  };
}

module.exports = { Movie, Person, Review, Tenant, bindModels };
