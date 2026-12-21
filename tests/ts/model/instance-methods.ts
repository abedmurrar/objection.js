import { Model } from '../../../';
import { Person } from '../fixtures/person';
import type { ModelJson } from '../../../typings/objection';

const takesPersonJson = (person: ModelJson<Person>) => true;

const person = Person.fromJson({ firstName: 'Jennifer' });
const personPojo = person.toJSON();

takesPersonJson(personPojo);

// Related models are plain objects in the JSON, recursively.
const petName: string | undefined = personPojo.pets?.[0]?.name;
// @ts-expect-error: the JSON has no model methods.
personPojo.$query();
// @ts-expect-error: nor do the related objects.
personPojo.pets?.[0]?.$query();

// `this.toJSON()` works inside a model's own methods.
class Greeter extends Model {
  name!: string;

  greeting(): string {
    return `Hi ${this.toJSON().name}`;
  }
}
