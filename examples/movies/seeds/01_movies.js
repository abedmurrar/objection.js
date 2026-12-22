'use strict';

// A small catalogue of made-up movies and people. Inserted as one graph per
// table group: `#id` names an object, and `#ref` refers to it elsewhere in the
// same graph, so the ids don't need to be known in advance.

const { Agency, Movie, Person, Studio } = require('../src/models');

exports.seed = async function seed(knex) {
  // Children first, because of the foreign keys.
  for (const table of [
    'posters',
    'reviews',
    'movie_producers',
    'movie_actors',
    'movies',
    'studios',
    'representations',
    'people',
    'agencies',
  ]) {
    await knex(table).delete();
  }

  await knex.transaction(async (trx) => {
    const [northlight, harbor] = await Agency.query(trx).insert([
      { name: 'Northlight Talent' },
      { name: 'Harbor Artists' },
    ]);

    const [meridian, blueFern, kestrel] = await Studio.query(trx).insert([
      { name: 'Meridian Pictures', country: 'US' },
      { name: 'Blue Fern Films', country: 'GB' },
      { name: 'Kestrel Studios', country: 'CA' },
    ]);

    // The people, with their agencies and mentors.
    await Person.query(trx).insertGraph(
      [
        {
          '#id': 'ada',
          name: 'Ada Marlowe',
          birthDate: '1971-03-14',
          awards: ['Silver Reel 2009'],
          contact: { email: 'ada@example.com' },
        },
        { '#id': 'tomas', name: 'Tomas Rhee', birthDate: '1980-11-02', mentor: { '#ref': 'ada' } },
        {
          '#id': 'lena',
          name: 'Lena Okafor',
          birthDate: '1985-06-21',
          agency: { id: northlight.id },
        },
        {
          '#id': 'rui',
          name: 'Rui Castillo',
          birthDate: '1979-01-30',
          agency: { id: northlight.id },
        },
        { '#id': 'mina', name: 'Mina Sato', birthDate: '1990-09-09', agency: { id: harbor.id } },
        { '#id': 'owen', name: 'Owen Hale', birthDate: '1968-04-05', awards: ['Golden Lens 2001'] },
        { '#id': 'priya', name: 'Priya Nand', birthDate: '1975-12-12' },
        {
          '#id': 'jonah',
          name: 'Jonah Weller',
          birthDate: '1994-07-17',
          mentor: { '#ref': 'owen' },
        },
      ],
      { allowRefs: true, relate: ['agency'] },
    );

    const people = Object.fromEntries(
      (await Person.query(trx).select('id', 'name')).map((it) => [
        it.name.split(' ')[0].toLowerCase(),
        it.id,
      ]),
    );
    const actor = (name, characterName, billingOrder) => ({
      id: people[name],
      characterName,
      billingOrder,
    });
    const producer = (name, credit) => ({ id: people[name], credit });

    // The movies, relating the people and studios above by id.
    await Movie.query(trx).insertGraph(
      [
        {
          title: 'The Quiet Harbor',
          releaseYear: 1998,
          runtimeMinutes: 112,
          studio: { id: meridian.id },
          director: { id: people.ada },
          metadata: { budget: 12000000, boxOffice: 48000000, genres: ['drama'] },
          actors: [
            actor('lena', 'Mara', 1),
            actor('rui', 'Tom', 2),
            actor('owen', 'The harbor master', 3),
          ],
          producers: [producer('priya', 'producer'), producer('owen', 'executive producer')],
          reviews: [{ score: 9, body: 'Patient and beautiful.' }, { score: 8 }, { score: 7 }],
          poster: { url: 'https://example.com/posters/quiet-harbor.jpg' },
        },
        {
          title: 'Northern Lights at Noon',
          releaseYear: 2004,
          runtimeMinutes: 98,
          studio: { id: blueFern.id },
          director: { id: people.tomas },
          metadata: { genres: ['comedy', 'romance'] },
          actors: [actor('mina', 'Elsa', 1), actor('jonah', 'Pim', 2)],
          producers: [producer('priya', 'producer')],
          reviews: [{ score: 6 }, { score: 8, body: 'Funnier than it looks.' }],
        },
        {
          title: 'Paper Orchards',
          releaseYear: 2011,
          runtimeMinutes: 125,
          studio: { id: kestrel.id },
          director: { id: people.ada },
          metadata: { budget: 30000000, boxOffice: 95000000, genres: ['drama', 'history'] },
          actors: [
            actor('lena', 'June', 1),
            actor('mina', 'Iris', 2),
            actor('rui', 'Father Lucas', 3),
          ],
          reviews: [{ score: 10 }, { score: 9 }, { score: 9 }, { score: 8 }],
          poster: { url: 'https://example.com/posters/paper-orchards.jpg' },
        },
        {
          title: 'Glass Weather',
          releaseYear: 2019,
          runtimeMinutes: 104,
          studio: { id: meridian.id },
          director: { id: people.tomas },
          metadata: { genres: ['thriller'] },
          actors: [actor('owen', 'Detective Varga', 1), actor('jonah', 'Kit', 2)],
          reviews: [{ score: 5, body: 'Two good scenes.' }],
        },
        {
          title: 'The Long Field',
          releaseYear: 2023,
          runtimeMinutes: 131,
          studio: { id: blueFern.id },
          director: { id: people.ada },
          actors: [actor('rui', 'Anders', 1), actor('lena', 'Ruth', 2)],
        },
      ],
      { relate: ['studio', 'director', 'actors', 'producers'] },
    );
  });
};
