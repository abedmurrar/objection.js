'use strict';

const Knex = require('knex');
const knexConfig = require('./knexfile');

const { Model } = require('objection');
const { Person } = require('./models/Person');

// Initialize knex.
const knex = Knex(knexConfig.development);

// Bind all Models to the knex instance. You only
// need to do this once before you use any of
// your model classes.
Model.knex(knex);

async function main() {
  // Delete all people from the db.
  await Person.query().delete();

  // Insert one row to the database.
  await Person.query().insert({
    name: 'Ada Brook',
    birthDate: '1970-03-02',
  });

  // Read all rows from the db.
  const people = await Person.query();

  console.log(people);
}

main()
  .then(() => knex.destroy())
  .catch((err) => {
    console.error(err);
    return knex.destroy();
  });
