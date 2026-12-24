import type { Loaded, ModelInstance } from '@abedmurrar/objection';
import { Person } from '../models/index.ts';

type PersonModel = ModelInstance<typeof Person>;

export type PersonDetail = Loaded<PersonModel, '[directedMovies, actedIn]'>;

// A person with the movies they directed and the ones they acted in.
export async function getPerson(id: number): Promise<PersonDetail> {
  return Person.query()
    .findById(id)
    .withGraphFetched('[directedMovies, actedIn]')
    .throwIfNotFound();
}

// What a person's page sums up. It needs both relations, and its parameter
// type says so: a caller that didn't load them doesn't compile.
export function filmography(person: PersonDetail) {
  return {
    directed: person.directedMovies.length,
    // `characterName` is typed: it comes from `through.modelClass`.
    roles: person.actedIn.map((movie) => `${movie.characterName ?? 'Unnamed'} in ${movie.title}`),
  };
}
