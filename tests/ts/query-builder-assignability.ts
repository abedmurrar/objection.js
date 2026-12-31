import { Model, type ModelClass, type QueryBuilder } from '../../';

// Which query builder types can be used as which others. TypeScript compares them by
// their type arguments, see the `out` of `QueryBuilder`.

class Animal extends Model {
  id!: number;
  name!: string;
  owner?: Owner;
}

class Dog extends Animal {
  barks!: boolean;
}

class Owner extends Model {
  id!: number;
  city!: string;
  pets?: Dog[];
}

// A query of dogs is a query of animals, as `Dog[]` is an `Animal[]`.
const animals: QueryBuilder<Animal>[] = [
  Dog.query(),
  Dog.query().where('barks', true).orderBy('name'),
  Dog.query().withGraphFetched('owner'),
  new Owner().$relatedQuery('pets'),
];
const animal: QueryBuilder<Animal, Animal> = new Dog().$query();
const maybeAnimal: QueryBuilder<Animal, Animal | undefined> = Dog.query().findById(1);
const count: QueryBuilder<Animal, number> = Dog.query().patch({ name: 'Rex' });
const anything: QueryBuilder<Model, unknown> = Dog.query().page(0, 10);

function byName<R>(query: QueryBuilder<Animal, R>, name: string): QueryBuilder<Animal, R> {
  return query.where('name', name);
}

const dogs: PromiseLike<Animal[]> = byName(Dog.query(), 'Rex');

// @ts-expect-error a query of animals can return cats
const notDogs: QueryBuilder<Dog> = Animal.query();
// @ts-expect-error
const notRelated: QueryBuilder<Owner> = Dog.query();
// @ts-expect-error it returns an array
const notOne: QueryBuilder<Animal, Animal> = Dog.query();
// @ts-expect-error it returns a number
const notRows: QueryBuilder<Animal> = Dog.query().delete();

// The model that a type takes from a query builder type can be used as a `Model`.
type ModelClassOf<QB> = QB extends QueryBuilder<infer M, any, any> ? ModelClass<M> : never;

function tableOf(modelClass: ModelClassOf<QueryBuilder<Dog>>): string {
  return new modelClass().$modelClass.tableName;
}

void [tableOf, animals, animal, maybeAnimal, count, anything, dogs];
void [notDogs, notRelated, notOne, notRows];
