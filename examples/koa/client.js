'use strict';

/**
 * This file contains a bunch of HTTP requests that use the
 * API defined in api.js.
 */

const axios = require('axios');
const qs = require('node:querystring');

const req = axios.create({
  baseURL: 'http://localhost:8641/',
  paramsSerializer: (params) => qs.stringify(params),
});

(async () => {
  const ada = await insertPersonWithRelations();
  await fetchPeople();

  await updatePerson(ada, { contact: { email: 'ada@example.com', phone: '555-0100' } });
  await deletePerson(ada.mentees[1]);

  const lia = await insertMenteeForPerson(ada, {
    name: 'Lia Park',
    birthDate: '1996-01-14',
  });

  await insertMenteeForPerson(ada.mentor, {
    name: 'Omar Hale',
    birthDate: '1975-06-30',
  });

  await fetchMentees(ada.mentor);

  const longNight = ada.directedMovies[0];
  await insertReviewForMovie(longNight, { score: 6, body: 'Slow in the middle.' });
  await fetchGoodReviews(longNight);

  const harbor = await insertMovie({ title: 'Quiet Harbor', releaseYear: 2026 });
  await addPersonToMovieAsActor(harbor, ada.mentees[0], 'Jonah');
  await addPersonToMovieAsActor(harbor, lia, 'Mara');
  await fetchActors(harbor);
  await removePersonFromMovie(harbor, lia);
})().catch((err) => {
  if (err.response) {
    console.error('error:', err.response.status, err.response.data);
  } else {
    console.error('error:', err);
  }

  process.exitCode = 1;
});

async function insertPersonWithRelations() {
  console.log(`
    ////////////////////////////////////////////////
    //       Insert a person with relations       //
    ////////////////////////////////////////////////
  `);

  const { data: ada } = await req.post('people', {
    name: 'Ada Brook',
    birthDate: '1970-03-02',

    mentor: {
      name: 'Nina Cole',
      birthDate: '1948-11-20',
    },

    directedMovies: [
      {
        title: 'The Long Night',
        releaseYear: 2024,

        reviews: [
          {
            score: 9,
            body: 'Gripping.',
          },
        ],
      },
    ],

    // Ada directs one movie and acts in another. `characterName` is
    // written to the `movie_actors` join table.
    actedIn: [
      {
        title: 'Northern Lights',
        releaseYear: 2019,
        characterName: 'Dr. Vale',
      },
    ],

    mentees: [
      {
        name: 'Sam Reed',
        birthDate: '1992-08-09',
      },
      {
        name: 'Lia Park',
        birthDate: '1996-01-14',
      },
    ],
  });

  console.dir(ada, { depth: null });
  return ada;
}

async function fetchPeople() {
  console.log(`
    ////////////////////////////////////////////////
    //      Fetch people using some filters       //
    ////////////////////////////////////////////////
  `);

  const { data: directors } = await req.get('people', {
    params: {
      select: ['id', 'name'],
      // Fuzzy name search. It matches the start of any word of the
      // name, so this finds Ada Brook.
      name: 'broo',
      isDirector: true,
      withMovieCount: true,
      withRoleCount: true,
      withGraph: '[directedMovies.reviews, mentees]',
    },
  });

  console.dir(directors, { depth: null });
}

async function updatePerson(person, patch) {
  console.log(`
    ////////////////////////////////////////////////
    //              Update a person               //
    ////////////////////////////////////////////////
  `);

  const { data } = await req.patch(`people/${person.id}`, patch);

  console.dir(data);
}

async function deletePerson(person) {
  console.log(`
    ////////////////////////////////////////////////
    //              Delete a person               //
    ////////////////////////////////////////////////
  `);

  const { data } = await req.delete(`people/${person.id}`);

  console.dir(data);
}

async function insertMenteeForPerson(person, mentee) {
  console.log(`
    ////////////////////////////////////////////////
    //         Add a mentee for a person          //
    ////////////////////////////////////////////////
  `);

  const { data } = await req.post(`people/${person.id}/mentees`, mentee);

  console.dir(data);
  return data;
}

async function fetchMentees(person) {
  console.log(`
    ////////////////////////////////////////////////
    //         Fetch a person's mentees           //
    ////////////////////////////////////////////////
  `);

  // Nina's mentees are Ada and Omar. Only Ada acts in Northern Lights.
  const { data } = await req.get(`people/${person.id}/mentees`, {
    params: {
      actorInMovie: 'Northern Lights',
    },
  });

  console.dir(data);
}

async function insertReviewForMovie(movie, review) {
  console.log(`
    ////////////////////////////////////////////////
    //          Add a review for a movie          //
    ////////////////////////////////////////////////
  `);

  const { data } = await req.post(`movies/${movie.id}/reviews`, review);

  console.dir(data);
}

async function fetchGoodReviews(movie) {
  console.log(`
    ////////////////////////////////////////////////
    //       Fetch a movie's good reviews         //
    ////////////////////////////////////////////////
  `);

  const { data } = await req.get(`movies/${movie.id}/reviews`, {
    params: {
      minScore: 8,
    },
  });

  console.dir(data);
}

async function insertMovie(movie) {
  console.log(`
    ////////////////////////////////////////////////
    //             Insert a new movie             //
    ////////////////////////////////////////////////
  `);

  const { data } = await req.post(`movies`, movie);

  console.dir(data);
  return data;
}

async function addPersonToMovieAsActor(movie, actor, characterName) {
  console.log(`
    ////////////////////////////////////////////////
    //        Connect a movie and an actor        //
    ////////////////////////////////////////////////
  `);

  const { data } = await req.post(`movies/${movie.id}/actors/${actor.id}`, { characterName });

  console.dir(data);
}

async function fetchActors(movie) {
  console.log(`
    ////////////////////////////////////////////////
    //          Fetch a movie's actors            //
    ////////////////////////////////////////////////
  `);

  const { data } = await req.get(`movies/${movie.id}/actors`);

  console.dir(data);
}

async function removePersonFromMovie(movie, actor) {
  console.log(`
    ////////////////////////////////////////////////
    //      Disconnect a movie and an actor       //
    ////////////////////////////////////////////////
  `);

  const { data } = await req.delete(`movies/${movie.id}/actors/${actor.id}`);

  console.dir(data);
}
