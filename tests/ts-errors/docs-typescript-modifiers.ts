// The named modifier errors shown in doc/fork/typescript.md. See scripts/typings-errors.js.
import { defineRelations, Model, type QueryBuilder } from '../../';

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

Person.query().modify('orderByBirthDate', 'desc');
// @error: Argument of type '"x"' is not assignable to parameter of type
Person.query().modify('orderByBirthDate', 'x');
// @error: Unknown modifier \"orderByBirthDat\"
Person.query().modify('orderByBirthDat');
// @error: Unknown modifier \"orderByBirthDat\" for \"mentees\"
Person.query().withGraphFetched('mentees(orderByBirthDat)');
