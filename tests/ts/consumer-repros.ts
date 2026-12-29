// Repros reported by a consumer (chat-api) moving to the fork.
import {
  Model,
  defineRelations,
  type AnyQueryBuilder,
  type ModelInstance,
  type QueryBuilder,
} from '../../';

class Pet extends Model {
  static tableName = 'pets';
  id!: number;
  ownerId!: number;
}

class Toy extends Model {
  static tableName = 'toys';
  id!: number;
  ownerId!: number;
}

class Person extends Model {
  static tableName = 'persons';
  id!: number;
  name!: string;

  static relationMappings = defineRelations(() => ({
    pets: {
      relation: Model.HasManyRelation,
      modelClass: Pet,
      join: { from: 'persons.id', to: 'pets.ownerId' },
    },
    toys: {
      relation: Model.HasManyRelation,
      modelClass: Toy,
      join: { from: 'persons.id', to: 'toys.ownerId' },
    },
  }));
}

type PersonModel = ModelInstance<typeof Person>;

// Modifiers that call other modifiers, on an `AnyQueryBuilder<M>`.
function byName(query: AnyQueryBuilder<PersonModel>) {
  query.where('name', 'x');
}

export function chained(query: AnyQueryBuilder<PersonModel>) {
  query.modify(byName).select('id');
  query.modify(byName).where('id', 1).orderBy('name');
}

// The methods that load relations return one query builder for an
// `AnyQueryBuilder<M>` too, not a union whose methods can't be called.
export function chainedGraph(query: AnyQueryBuilder<PersonModel>) {
  query
    .withGraphFetched({ pets: true })
    .modifyGraph('pets', (pets) => {
      pets.orderBy('id');
    })
    .orderBy('name');
  query
    .withGraphFetched('pets')
    .runAfter((result) => result)
    .where('id', 1);
  query.withGraphJoined('pets').orderBy('name').limit(1);
  query.modify((qb) => qb.withGraphFetched('pets')).orderBy('name');
  query.modify(() => Person.query().withGraphFetched('pets')).orderBy('name');
}

// Modifiers that return the query builder only sometimes, or `any`.
function ifNamed(query: AnyQueryBuilder<PersonModel>, name?: string) {
  return name ? query.where('name', name) : undefined;
}

export async function returnedSometimes(name?: string) {
  const people = await Person.query().modify(ifNamed, name).modify(ifNamed).orderBy('name');
  const petCount: number | undefined = people[0].pets?.length;

  // One of two relations is loaded, so each may be missing.
  const loaded = await Person.query()
    .modify((query) => (name ? query.withGraphFetched('pets') : query.withGraphFetched('toys')))
    .orderBy('name');
  const loadedCount: number | undefined = loaded[0].pets?.length ?? loaded[0].toys?.length;

  await Person.query()
    .modify((query): any => query)
    .orderBy('name')
    .limit(1);

  return [petCount, loadedCount];
}

// One modifier for queries of one and of many models, also of a relation.
const petsOrPet = (query: QueryBuilder<Pet, Pet[] | Pet>) => query.orderBy('id');
const personsOrPerson = (query: QueryBuilder<PersonModel, PersonModel[] | PersonModel>) => {
  query.orderBy('id');
};
const idAbove = (query: QueryBuilder<Pet, Pet[] | Pet>, id: number) => query.where('id', '>', id);

export async function ofOneOrMany() {
  const people = await Person.query()
    .modify(personsOrPerson)
    .withGraphFetched({ pets: { $modify: petsOrPet } });
  await Person.query().withGraphJoined({
    pets: { $modify: [petsOrPet, (query) => query.modify(idAbove, 1)] },
  });
  await Person.query().modifyGraph('pets', petsOrPet);
  await Pet.query().modify(petsOrPet).modify(idAbove, 1).findById(1);
  return people[0].pets.length;
}

// `$setRelated()` and `$appendRelated()` check the relation name and the
// related models, like `relatedQuery()` does.
export async function setRelated(person: PersonModel, relationName: string) {
  const pets = await Pet.query();
  const pet = Pet.fromJson({ id: 1, ownerId: 1 });

  person.$setRelated('pets', pets);
  person.$setRelated('pets', pet);
  person.$setRelated('pets', [pet]);
  person.$setRelated('pets', null);
  person.$appendRelated('pets', pets);

  // On rows, which don't have the relations the query didn't load.
  const row = (await Person.query())[0];
  row.$setRelated('pets', pets);

  // Names that can't be checked need the related model type.
  person.$setRelated<Pet>(relationName, pets);
  person.$setRelated(Person.getRelation('pets'), pets);

  // A model without known relations takes any name.
  pet.$setRelated('owner', person);
}
