import { Model } from '../../../';
import { Animal } from '../fixtures/animal';
import { Person } from '../fixtures/person';

// The visitor of traverse() gets the models of the class that it's given.

declare const person: Person;
declare const people: Person[];

Model.traverse(Animal, people, (animal, parent, relationName) => {
  const name: string | undefined = animal.name;
  const model: Model = parent;
  const relation: string = relationName;

  // @ts-expect-error An animal has no last name.
  void animal.lastName;
  void [name, model, relation];
});

Person.traverse(Animal, person, (animal: Animal) => {
  void animal.name;
});
Person.traverse(Model, person, (model) => {
  void model.$id();
});
Person.traverse(people, (model) => {
  void model.$id();
});

// A visitor for any model takes those of one class too.
const visitor = (model: Model): void => {
  model.$id();
};
Person.traverse(Animal, people, visitor);

async function asyncVisitors(filter: typeof Model) {
  await Person.traverseAsync(Animal, people, async (animal) => {
    void animal.name;
  });
  await person.$traverseAsync(Animal, async (animal) => {
    void animal.name;
  });
  await Person.traverseAsync(filter, people, async (model) => {
    void model.$id();
  });
}

const same: Person = person.$traverse(Animal, (animal) => {
  void animal.name;
});

// @ts-expect-error The visitor takes people, and gets animals.
person.$traverse(Animal, (model: Person) => {
  void model.lastName;
});

void [asyncVisitors, same];
