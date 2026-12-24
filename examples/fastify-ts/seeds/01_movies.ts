import type { Knex } from 'knex';

// Replaces all the data. RESTART IDENTITY starts the ids at 1 again, so the
// seed data has the same ids every time: Ada Brook is person 1, and so on.
export async function seed(knex: Knex): Promise<void> {
  await knex.raw('TRUNCATE reviews, movie_actors, movies, people RESTART IDENTITY CASCADE');

  await knex('people').insert(
    ['Ada Brook', 'Ben Ortiz', 'Cora Lind', 'Dev Patel', 'Ena Sato', 'Finn Wolfe'].map((name) => ({
      name,
    })),
  );

  const movies = [
    { title: 'The Long Night', releaseYear: 2024, directorId: 1, genres: ['Drama', 'Thriller'] },
    { title: 'Night Shift', releaseYear: 2019, directorId: 1, genres: ['Comedy'] },
    { title: 'Paper Boats', releaseYear: 2021, directorId: 2, genres: ['Drama'] },
    { title: 'Salt and Iron', releaseYear: 2016, directorId: 2, genres: ['Drama', 'History'] },
    { title: 'Glass Harbor', releaseYear: 2022, directorId: 3, genres: ['Thriller'] },
    { title: '100% Cotton', releaseYear: 2018, directorId: 3, genres: ['Comedy'] },
    { title: 'Northern Lights', releaseYear: 2023, directorId: null, genres: ['Documentary'] },
    { title: 'The Last Ferry', releaseYear: 2020, directorId: 2, genres: ['Drama'] },
  ];

  await knex('movies').insert(
    movies.map(({ genres, ...movie }) => ({ ...movie, metadata: { genres } })),
  );

  await knex('movie_actors').insert([
    { movieId: 1, personId: 4, characterName: 'Mara', billingOrder: 1 },
    { movieId: 1, personId: 5, characterName: 'Jonas', billingOrder: 2 },
    { movieId: 1, personId: 6, characterName: 'The Driver', billingOrder: 3 },
    { movieId: 2, personId: 5, characterName: 'Sam', billingOrder: 1 },
    { movieId: 3, personId: 4, characterName: 'Ruth', billingOrder: 1 },
    { movieId: 5, personId: 6, characterName: 'Kai', billingOrder: 1 },
    { movieId: 5, personId: 3, characterName: 'Officer Lund', billingOrder: 2 },
  ]);

  await knex('reviews').insert([
    { movieId: 1, score: 9, body: 'Tense and well made.', createdAt: '2024-03-01T10:00:00Z' },
    { movieId: 1, score: 7, body: 'Too long by half an hour.', createdAt: '2024-03-05T10:00:00Z' },
    { movieId: 2, score: 6, body: null, createdAt: '2019-08-01T10:00:00Z' },
    { movieId: 3, score: 8, body: 'Quiet and moving.', createdAt: '2021-05-01T10:00:00Z' },
    { movieId: 5, score: 10, body: 'The best of the year.', createdAt: '2022-11-01T10:00:00Z' },
  ]);
}
