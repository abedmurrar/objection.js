// Error message tests. See scripts/typings-errors.js.
import { Model, type QueryBuilder } from '../../';

class Pet extends Model {
  name!: string;

  static modifiers = {
    onlyDogs(query: QueryBuilder<Pet>) {
      query.where('species', 'dog');
    },
  };
}

class Person extends Model {
  firstName!: string;

  static relationMappings = () => ({
    pets: {
      relation: Model.HasManyRelation,
      modelClass: Pet,
      join: { from: 'persons.id', to: 'pets.ownerId' },
    },
    children: {
      relation: Model.HasManyRelation,
      modelClass: Person,
      join: { from: 'persons.id', to: 'persons.parentId' },
    },
  });
}

// @error: Argument of type '"onlyCats"' is not assignable to parameter of type '"onlyCats" & { '~error': "Unknown modifier \"onlyCats\""; }'.
Pet.query().modify('onlyCats');

// @error: '~error': "Unknown modifier \"onlyCats\" for \"pets\""
Person.query().withGraphFetched('pets(onlyCats)');

// The modifier loads one of the two relations.
export async function petCounts(withPets: boolean) {
  const people = await Person.query().modify((query) =>
    withPets ? query.withGraphFetched('pets') : query.withGraphFetched('children'),
  );

  // @error: Object is possibly 'undefined'.
  return people[0].pets.length;
}
