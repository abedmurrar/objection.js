// Error message tests. See scripts/typings-errors.js.
import { Model, type QueryBuilder } from '../../';

class Toy extends Model {
  id!: number;
}

class Pet extends Model {
  name!: string;
  toys?: Toy[];
}

class Person extends Model {
  firstName!: string;
  pets?: Pet[];
  mom?: Person | null;
}

function forPersons(query: QueryBuilder<Person>) {
  query.orderBy('id');
}

// @error: '~error': "Unknown relation \"pet\""
Person.query().withGraphFetched('pet');

// @error: '~error': "Unknown relation \"toyz\" at \"mom.pets\""
Person.query().withGraphFetched('[pets, mom.pets.toyz]');

// @error: '~error': "Unknown relation \"toyz\" at \"animals\""
Person.query().withGraphFetched('pets as animals.toyz');

// @error: '~error': "Missing \"]\" in relation expression"
Person.query().withGraphFetched('[pets, mom');

// @error: '~error': "Unexpected \"]\" in relation expression"
Person.query().withGraphFetched('pets]');

// @error: '~error': "Unknown relation \"toyz\" at \"pets\""
Person.query().withGraphFetched({ pets: { toyz: true } });

// @error: '~error': "Unknown key \"$modfy\" at \"pets\". The keys of a node are $relation, $modify, $recursive and $allRecursive"
Person.query().withGraphFetched({ pets: { $modfy: 'orderByName' } });

// @error: '~error': "The value of \"mom.pets\" must be true, false or an object"
Person.query().withGraphFetched({ mom: { pets: 1 } });

// With strictNullChecks only: without it, null is assignable to every type.
// @error: '~error': "The value of \"pets\" must be true, false or an object"
Person.query().withGraphFetched({ pets: null });

// @error: '~error': "$recursive at \"mom\" must be true, false or a depth"
Person.query().withGraphFetched({ mom: { $recursive: 'yes' } });

// @error: '~error': "The $modify function of \"pets\" takes the query builder of another model"
Person.query().withGraphFetched({ pets: { $modify: forPersons } });

// @error: '~error': "The $modify function of \"pets\" must take a query builder"
Person.query().withGraphFetched({ pets: { $modify: (id: number) => id } });

// The functions of `$modify` get the query builder of the related model, also
// under an alias.
Person.query().withGraphFetched({
  pets: {
    $modify: (query) => {
      // @error: Type 'QueryBuilder<Pet, Row<Pet>[], QueryBuilderItemState<Row<Pet>>>' is not assignable to type 'number'.
      const notNumber: number = query;
    },
  },
  animals: {
    $relation: 'pets',
    $modify: (query) => {
      // @error: Type 'QueryBuilder<Pet, Row<Pet>[], QueryBuilderItemState<Row<Pet>>>' is not assignable to type 'number'.
      const notNumber: number = query;
    },
  },
});

async () => {
  const people = await Person.query().withGraphFetched('pets');

  // @error: Property 'toys' does not exist on type 'Row<Pet>'.
  people[0].pets[0].toys;

  // @error: Argument of type '"pet"' is not assignable to parameter of type '"Unknown relation \"pet\""'.
  Person.query().withGraphFetched('pets').modifyGraph('pet', 'orderByName');

  // @error: '~error': "The modifier is for a different model than the query"
  Person.query().withGraphFetched('pets').modifyGraph('pets', forPersons);
};
