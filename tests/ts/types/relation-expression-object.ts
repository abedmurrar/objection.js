import { Model, type ModelType, type QueryBuilder, type RelationExpressionOf } from '../../../';
import type { Equal, Expect } from '../_utils/expect';

// Relation expressions in object notation: the keys and values are checked, and
// the functions of `$modify` get the query builder of the related model, also
// under an alias.

class Toy extends Model {
  static tableName = 'toys';

  id!: number;
  name!: string;
}

class Pet extends Model {
  static tableName = 'pets';

  id!: number;
  name!: string;
  species!: string;
  toys?: Toy[];
  owner?: Person;
}

class Person extends Model {
  static tableName = 'persons';

  id!: number;
  firstName!: string;
  pets?: Pet[];
  mom?: Person | null;
  children?: Person[];
}

// True when the query builder `QB` queries model `M`.
type Queries<QB extends { ModelType: any }, M> = Equal<ModelType<QB>, M>;

function forPets(query: QueryBuilder<Pet>) {
  query.orderBy('name');
}

function forPersons(query: QueryBuilder<Person>) {
  query.orderBy('firstName');
}

declare const withPets: boolean;

() => {
  // The functions of `$modify` are typed by their relation.
  Person.query().withGraphFetched({
    pets: {
      $modify: (query) => {
        type _ = Expect<Queries<typeof query, Pet>>;
        query.where('species', 'dog');
      },
      toys: {
        $modify: (query) => {
          type _ = Expect<Queries<typeof query, Toy>>;
        },
      },
    },
    mom: {
      $modify: (query) => {
        type _ = Expect<Queries<typeof query, Person>>;
      },
    },
  });

  // Also in an array, with names, and under an alias.
  Person.query().withGraphFetched({
    pets: {
      $modify: [
        'orderByName',
        (query) => {
          type _ = Expect<Queries<typeof query, Pet>>;
        },
      ],
    },
  });
  Person.query().withGraphFetched({
    animals: {
      $relation: 'pets',
      $modify: (query) => {
        type _ = Expect<Queries<typeof query, Pet>>;
      },
      playthings: {
        $relation: 'toys',
        $modify: (query) => {
          type _ = Expect<Queries<typeof query, Toy>>;
        },
      },
    },
  });
  Person.query().withGraphJoined({
    pets: {
      $modify: (query) => {
        type _ = Expect<Queries<typeof query, Pet>>;
      },
    },
  });

  // Also in `fetchGraph()`, of a model class and of an instance or a row.
  Person.fetchGraph({} as Person, {
    pets: {
      $modify: (query) => {
        type _ = Expect<Queries<typeof query, Pet>>;
      },
    },
  });
  async () => {
    const row = await Person.query().findById(1).throwIfNotFound();

    for (const person of [row, new Person()]) {
      person.$fetchGraph({
        pets: {
          $modify: (query) => {
            type _ = Expect<Queries<typeof query, Pet>>;
          },
          toys: {
            $modify: (query) => {
              type _ = Expect<Queries<typeof query, Toy>>;
            },
          },
        },
        animals: {
          $relation: 'pets',
          $modify: (query) => {
            type _ = Expect<Queries<typeof query, Pet>>;
          },
        },
      });
    }

    await row.$fetchGraph({ pets: { $modify: (query) => query.where('species', 'dog') } });
    // @ts-expect-error
    row.$fetchGraph({ pets: { $modify: (query) => query.noSuchMethod() } });
    // @ts-expect-error
    row.$fetchGraph({ pest: true });
  };

  // Named functions of the related model, and objects of `where()` values.
  Person.query().withGraphFetched({ pets: { $modify: forPets } });
  Person.query().withGraphFetched({ pets: { $modify: { species: 'dog' } } });

  // `false` and `undefined` skip a relation, so relations can be loaded on a
  // condition.
  Person.query().withGraphFetched({ pets: withPets, mom: false, children: undefined });
  Person.query().withGraphFetched({ mom: { $recursive: true }, children: { $recursive: 2 } });
  Person.query().withGraphFetched({ children: { $recursive: true, pets: { toys: true } } });
  Person.query().withGraphFetched({ $allRecursive: true });
  Person.query().withGraphFetched({ children: { $allRecursive: true } });

  // A function of another model.
  // @ts-expect-error
  Person.query().withGraphFetched({ pets: { $modify: forPersons } });
  // @ts-expect-error
  Person.query().withGraphFetched({ pets: { $modfy: 'orderByName' } });
  // @ts-expect-error
  Person.query().withGraphFetched({ pets: { toys: { $modfy: 'orderByName' } } });
  // @ts-expect-error
  Person.query().withGraphFetched({ animals: { $relaton: 'pets' } });
  // @ts-expect-error
  Person.query().withGraphFetched({ pets: 1 });
  // @ts-expect-error
  Person.query().withGraphFetched({ pets: 'toys' });
  // @ts-expect-error
  Person.query().withGraphFetched({ mom: { $recursive: 'yes' } });
  // @ts-expect-error
  Person.query().withGraphFetched({ pets: { $modify: 5 } });
  // @ts-expect-error
  Person.query().withGraphFetched({ $allRecursive: 'yes' });
  // @ts-expect-error
  Person.query().withGraphFetched({ animals: { $relation: 'pets', toyz: true } });
};

// The type of an expression that is built before the query.
const expression: RelationExpressionOf<Person> = {
  pets: { $modify: (query) => query.orderBy('name'), toys: true },
  mom: true,
};

() => {
  Person.query().withGraphFetched(expression);
  Person.query().allowGraph(expression);
};
