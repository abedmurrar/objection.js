'use strict';

const { Person } = require('../models');

const DETAIL_GRAPH =
  '[agency, mentor(summary), mentees(summary), directedMovies(summary), actedIn(summary), producedMovies(summary)]';

async function listPeople({ page, pageSize, name }) {
  const query = Person.query().modify('summary').orderBy('people.name').orderBy('people.id');

  if (name !== undefined) {
    query.modify('nameContains', name);
  }

  return query.page(page, pageSize);
}

async function getPerson(id) {
  return Person.query().findById(id).withGraphFetched(DETAIL_GRAPH).throwIfNotFound();
}

// Creates a person, and relates the agency and mentor given by `id`:
// `{ name: 'Ann', agency: { id: 2 } }`.
async function createPerson(graph) {
  return Person.transaction(async (trx) => {
    const person = await Person.query(trx)
      .allowGraph('[agency, mentor]')
      .insertGraph(graph, { relate: true });

    return Person.query(trx).findById(person.id).withGraphFetched(DETAIL_GRAPH);
  });
}

// The movies a person acted in, newest first, with their character from the
// join table.
async function filmography(id) {
  await Person.query().findById(id).select('id').throwIfNotFound();

  return (
    Person.relatedQuery('actedIn')
      .for(id)
      // With a select, the join table's columns are selected by name.
      .select(
        'movies.id',
        'movies.title',
        'movies.releaseYear',
        'movie_actors.characterName',
        'movie_actors.billingOrder',
      )
      .orderBy('movies.releaseYear', 'desc')
      .orderBy('movies.id')
  );
}

module.exports = { listPeople, getPerson, createPerson, filmography };
