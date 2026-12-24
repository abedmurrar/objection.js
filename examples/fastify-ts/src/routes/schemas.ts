// The JSON schemas of the routes. Fastify checks the params and the query
// strings with them, and converts '7' to 7, so the handlers get numbers. The
// bodies are checked by the models' `jsonSchema`: here only that they're
// objects, so that an array can't insert many rows.

export const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'integer', minimum: 1, maximum: 2147483647 } },
} as const;

export interface IdParams {
  id: number;
}

export const objectBody = { type: 'object' } as const;
