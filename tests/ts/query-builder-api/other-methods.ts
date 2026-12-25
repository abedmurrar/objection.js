import { Person } from '../fixtures/person';
import { UniqueViolationError } from 'db-errors';
import { Animal } from '../fixtures/animal';
import type { Knex } from 'knex';
import { Model, transaction, withPrimary, withSqlTags } from '../../../typings/objection';

(async () => {
  const debugResult = Person.query().joinRelated('children').where('age', '>', '21').debug();

  const personId = 1;
  const pets = await Person.relatedQuery('pets').for(personId);

  const builder = Person.query().context({ something: 'hello' });
  const context = builder.context();

  Person.query().context({
    runBefore(result: any, builder: any) {
      return result;
    },
    runAfter(result: any, builder: any) {
      return result;
    },
    onBuild(builder: any) {},
  });

  Person.query()
    .withGraphFetched('[movies, children.movies]')
    .context({
      onBuild(builder: any) {
        builder.withSchema('someSchema');
      },
    });

  builder.context({
    foo: 'bar',
  });

  builder.tableNameFor(Person);
  builder.tableRefFor(Person);

  builder.reject('something went wrong');
  builder.resolve({});

  builder.isExecutable();

  builder.isFind();
  builder.isInsert();
  builder.isUpdate();
  builder.isDelete();
  builder.isRelate();
  builder.isUnrelate();
  builder.isInternal();

  builder.hasWheres();
  builder.hasSelects();
  builder.hasWithGraph();
  builder.has('range');
  builder.clear('orderBy').has('orderBy');
  // The names of knex.
  builder.clear('order').clear('join').clear('with').clear('group').clear('select');

  Person.query()
    .runBefore(async (result) => {
      console.log('hello 1');

      console.log('hello 2');
      return result;
    })
    .runBefore((result) => {
      console.log('hello 3');
      return result;
    });

  Person.query()
    .onBuild((builder) => {
      builder.where('id', 1);
    })
    .onBuild((builder) => {
      builder.orWhere('id', 2);
    });

  Person.query().onBuildKnex((knexBuilder, objectionBuilder) => {
    knexBuilder.where('id', 1);
  });

  Person.query()
    .runAfter(async (models, queryBuilder) => {
      return models;
    })
    .runAfter(async (models, queryBuilder) => {
      models.push(Person.fromJson({ firstName: 'Jennifer' }));
      return models;
    });

  Person.query()
    .onError(async (error, queryBuilder) => {
      if (error instanceof UniqueViolationError) {
        return { error: 'some error occurred' };
      } else {
        return Promise.reject(error);
      }
    })
    .where('age', '>', 30);

  await Person.query()
    .joinRelated('children.children.pets')
    .select('children:children:pets.*')
    .castTo(Animal);

  await Person.query()
    .joinRelated('children.pets')
    .select(['children:pets.id as animalId', 'children.firstName as childFirstName'])
    .castTo(Model);

  const modelClass = builder.modelClass();

  builder.toString();

  Person.query().where('firstName', 'something');

  const trx = await transaction.start(Person);
  builder.transacting(trx);

  builder.clone();
  builder.execute();

  builder.then(
    () => {
      console.log('success');
    },
    () => {
      console.log('error');
    },
  );

  // builder.map((obj) => obj);
  // builder.reduce()

  builder.catch((error) => {
    console.log(error);
  });

  // builder.bind()
  // builder.asCallback();
  // builder. nodeify()

  const query = Person.query().where('age', '>', 20);

  const [total, models] = await Promise.all([query.resultSize(), query.offset(100).limit(50)]);

  await Person.query().where('age', '>', 20).page(5, 100);

  await Person.query().where('age', '>', 20).range(0, 100);

  await Person.query().where('age', '>', 20).limit(10).range();

  await Person.query().first();

  const first: Person | undefined = await Person.query().first('id', 'firstName');
  const firstOfArray: Person | undefined = await Person.query().first(['id', 'firstName']);

  await Person.query().where('name', 'Java').andWhere('isModern', true).throwIfNotFound();

  builder.timeout(2000, {
    cancel: true,
  });

  builder.connection(Person.knex());

  const controller = new AbortController();
  const signalled: Person[] = await Person.query().signal(controller.signal).where('id', 1);
  await Person.query().withGraphFetched('pets').signal(AbortSignal.timeout(1000));

  const tagged: Person[] = await Person.query().sqlTags({ action: 'list', page: 2, admin: false });
  const counted: number = await withSqlTags({ route: '/people' }, () =>
    Person.query().resultSize(),
  );
  const people: Person[] = await withSqlTags({ route: '/people' }, () => Person.query());
  const value: string = withSqlTags({ route: '/people' }, () => 'sync');
  const later: Promise<number> = withSqlTags({ job: 'report' }, async () => 1);
  // @ts-expect-error: a tag is a string, a number or a boolean.
  Person.query().sqlTags({ user: { id: 1 } });
  // @ts-expect-error not an AbortSignal
  Person.query().signal(1000);

  Person.replicas(Person.knex());
  Person.replicas([Person.knex(), Person.knex()]);
  Person.replicas(null);
  const replicas: readonly Knex[] = Person.replicas();
  const fresh: Person | undefined = await Person.query().usePrimary().findById(1);
  const afterWrite: Person[] = await withPrimary(() => Person.query());
  const written: number = await withPrimary(async () => {
    await Person.query().insert({ firstName: 'Ann' });
    return Person.query().resultSize();
  });
  // @ts-expect-error a replica is a knex instance
  Person.replicas('replica');

  Person.query().modify('defaultSelects');
  Person.query().modify(['defaultSelects', 'orderByAge']);
  // @ts-expect-error unknown named modifier
  Person.query().modify('someModifier', 'foo', 1);
  // @ts-expect-error
  Person.query().modify(['someModifier', 'orderByAge']);

  function modifierFunc(query: any, arg1: any, arg2: any) {
    query.where(arg1, arg2);
  }

  Person.query().modify(modifierFunc, 'foo', 1);

  await Person.query()
    .modifiers({
      selectFields: (query) => query.select('id', 'name'),
      // In the following modifier, `filterGender` is a modifier
      // registered in Person.modifiers object. Query modifiers
      // can be used to bind arguments to model modifiers like this.
      filterWomen: (query) => query.modify('filterGender', 'female'),
    })
    .modify('selectFields')
    .withGraphFetched('children(selectFields, filterWomen)');

  Person.query().modifiers();
  const plan: Record<string, unknown>[] = await Person.query().where('age', '>', 30).explain();
  await Person.query().explain({ analyze: true, format: 'tree' });
  // @ts-expect-error: an unknown format.
  await Person.query().explain({ format: 'graphviz' });
})();
