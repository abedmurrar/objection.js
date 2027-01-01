// Selecting `undefined` throws when the query is built, so it's a type error.

import { Model } from '../../';

class Person extends Model {
  static tableName = 'persons';

  id!: number;
  name!: string;
}

(all: boolean) => {
  // @error: No overload matches this call
  Person.query().select('id', all ? 'name' : undefined);

  // @error: No overload matches this call
  Person.query().distinct('id', undefined);
};
