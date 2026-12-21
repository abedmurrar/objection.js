// The named modifier examples of doc/fork/typescript.md. They must keep compiling.
import { defineRelations, Model, type ModelInstance, type QueryBuilder } from '../../../';
import { expectType } from '../_utils/expect';

class Person extends Model {
  static tableName = 'people';

  id!: number;
  name!: string;
  birthDate!: string | null;
  mentorId!: number | null;

  static relationMappings = defineRelations(() => ({
    mentees: {
      relation: Model.HasManyRelation,
      modelClass: Person,
      join: { from: 'people.id', to: 'people.mentorId' },
    },
  }));

  static modifiers = {
    orderByBirthDate(query: QueryBuilder<Person>, direction: 'asc' | 'desc') {
      query.orderBy(Person.ref('birthDate'), direction);
    },
    orderByName(query: QueryBuilder<Person>) {
      query.orderBy('name');
    },
  };
}

export async function modifiers() {
  await Person.query().modify('orderByBirthDate', 'desc');
  await Person.query().modify('orderByName').modify('orderByBirthDate', 'asc');

  const people = await Person.query().withGraphFetched('mentees(orderByName)');
  expectType<ModelInstance<typeof Person>[]>()(people[0].mentees);
}
