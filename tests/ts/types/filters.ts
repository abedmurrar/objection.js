import { Model, type Filters, type ModelInstance, type QueryBuilder } from '../../../';
import { expectType } from '../_utils/expect';

// Named filters: a model's static `filters` and the query's `filters()`.

class Pet extends Model {
  static tableName = 'pets';

  id!: number;
  tenantId!: number;
  species!: string;

  static filters = {
    tenant(query: QueryBuilder<Pet>, tenantId: number) {
      query.where(`${query.tableRef()}.tenantId`, tenantId);
    },
    species(query: QueryBuilder<Pet>, species: string) {
      query.where(`${query.tableRef()}.species`, species);
    },
  };
}

class Person extends Model {
  static tableName = 'persons';

  id!: number;
  tenantId!: number;
  pets?: Pet[];

  // With the `Filters` type, the query parameter gets its type from it.
  static filters: Filters<QueryBuilder<Person>> = {
    tenant: (query, tenantId: number) => {
      query.where(`${query.tableRef()}.tenantId`, tenantId);
    },
  };

  static relationMappings = () => ({
    pets: {
      relation: Model.HasManyRelation,
      modelClass: Pet,
      join: { from: 'persons.id', to: 'pets.ownerId' },
    },
  });
}

export async function filters() {
  // filters() keeps the type of the query.
  const plain = await Person.query().where('id', '>', 1);
  expectType<typeof plain>()(await Person.query().filters({ tenant: 7 }).where('id', '>', 1));

  const one = await Person.query().findById(1);
  expectType<typeof one>()(await Person.query().filters({ tenant: 7, species: 'dog' }).findById(1));

  const pets = await Person.relatedQuery('pets').for(1);
  expectType<typeof pets>()(await Person.relatedQuery('pets').for(1).filters({ tenant: 7 }));

  const active: Record<string, unknown> = Person.query().filters({ tenant: 7 }).filters();
  expectType<Record<string, unknown>>()(active);

  // A model instance's queries have it too.
  const model = new Person() as ModelInstance<typeof Person>;
  await model.$relatedQuery('pets').filters({ species: 'dog' });
  await model.$query().filters({ tenant: 7 }).patch({ tenantId: 8 });

  // @ts-expect-error The filters are an object of names and arguments.
  Person.query().filters('tenant');

  // A model's filters fit the type of the base class's.
  const declared: Filters | null = Person.filters;
  const declaredOfPet: Filters | null = Pet.filters;
  return [declared, declaredOfPet];
}
