import type { FastifyPluginAsync } from 'fastify';
import { filmography, getPerson } from '../services/people.ts';
import { idParams, type IdParams } from './schemas.ts';

export const peopleRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Params: IdParams }>('/:id', { schema: { params: idParams } }, async (request) => {
    const person = await getPerson(request.params.id);
    return { ...person.toJSON(), filmography: filmography(person) };
  });
};
