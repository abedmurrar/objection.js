'use strict';

// 5 directors and 30 movies, enough for a few pages, and 2 reviews for every
// third movie. Written with knex: the seed replaces everything, the deleted
// rows too, which the models' delete() would only hide.

const directors = ['Ada Brook', 'Mia Stone', 'Lena Holm', 'Ida Brandt', 'Noor Haddad'];
const genres = ['drama', 'comedy', 'thriller', 'documentary'];
const words = [
  'Quiet',
  'Harbor',
  'Northern',
  'Lights',
  'Paper',
  'Orchards',
  'Glass',
  'Weather',
  'Long',
  'Field',
];

exports.seed = async (knex) => {
  await knex('reviews').del();
  await knex('movies').del();
  await knex('people').del();

  await knex('people').insert(directors.map((name, i) => ({ id: i + 1, name })));

  const movies = [];
  const reviews = [];

  for (let id = 1; id <= 30; ++id) {
    movies.push({
      id,
      title: `${words[id % words.length]} ${words[(id * 3 + 1) % words.length]} ${id}`,
      genre: genres[id % genres.length],
      releaseYear: 1990 + id,
      directorId: (id % directors.length) + 1,
      internalNote: `Licence ends ${2030 + (id % 5)}`,
    });

    if (id % 3 === 0) {
      reviews.push(
        { movieId: id, author: 'Sam', score: (id % 10) + 1, body: 'Worth the time.' },
        { movieId: id, author: 'Ola', score: ((id + 4) % 10) + 1, body: 'Too long.' },
      );
    }
  }

  await knex('movies').insert(movies);
  await knex('reviews').insert(reviews);
};
