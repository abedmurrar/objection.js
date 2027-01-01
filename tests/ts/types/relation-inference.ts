import {
  Model,
  QueryBuilder,
  type QueryBuilderState,
  type DefaultQueryBuilderState,
  type RelationMappingsThunk,
  type ModelInstance,
  type ModelProps,
  type ModelRelations,
  type ModelRow,
  type RelationsOf,
  defineRelations,
} from '../../../';
import { type Equal, type Expect, expectType } from '../_utils/expect';

// Relation types are inferred from `relationMappings`. The relation properties
// don't need to be declared in the model.

class SoftDeleteQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  declare '~rebind': SoftDeleteQueryBuilder<this['~M'], this['~R'], this['~S']>;

  active(): this {
    return this.whereNull('deletedAt');
  }
}

abstract class BaseModel extends Model {
  static QueryBuilder = SoftDeleteQueryBuilder;
  declare QueryBuilderType: SoftDeleteQueryBuilder<this>;
}

declare const requiredModel: any;

class User extends BaseModel {
  static tableName = 'users';

  id!: number;
  name!: string;
  momId?: number | null;

  static relationMappings = () => ({
    pets: {
      relation: Model.HasManyRelation,
      modelClass: Pet,
      join: { from: 'users.id', to: 'pets.ownerId' },
    },
    mom: {
      relation: Model.BelongsToOneRelation,
      modelClass: User,
      join: { from: 'users.momId', to: 'users.id' },
    },
    // Without `defineRelations` the names of the extra columns are inferred
    // as `string[]` and can't be used.
    courses: {
      relation: Model.ManyToManyRelation,
      modelClass: () => Course,
      join: {
        from: 'users.id',
        through: { from: 'courseUsers.userId', to: 'courseUsers.courseId', extra: ['role'] },
        to: 'courses.id',
      },
    },
    firstCourse: {
      relation: Model.HasOneThroughRelation,
      modelClass: () => Course,
      join: {
        from: 'users.id',
        through: { from: 'courseUsers.userId', to: 'courseUsers.courseId' },
        to: 'courses.id',
      },
    },
    // Module paths and untyped classes (like `require()`) can't be inferred.
    webhooks: {
      relation: Model.HasManyRelation,
      modelClass: 'Webhook',
      join: { from: 'users.id', to: 'webhooks.userId' },
    },
    required: {
      relation: Model.BelongsToOneRelation,
      modelClass: requiredModel,
      join: { from: 'users.requiredId', to: 'required.id' },
    },
  });
}

class Pet extends BaseModel {
  static tableName = 'pets';

  id!: number;
  name!: string;
  ownerId!: number;
  deletedAt?: Date | null;

  // An object works too.
  static relationMappings = {
    owner: {
      relation: Model.BelongsToOneRelation,
      modelClass: () => User,
      join: { from: 'pets.ownerId', to: 'users.id' },
    },
  };
}

class CourseUser extends BaseModel {
  static tableName = 'courseUsers';

  role!: 'admin' | 'member';
  joinedAt!: Date;
}

class Course extends BaseModel {
  static tableName = 'courses';

  id!: number;
  title!: string;

  // `defineRelations` keeps the names of the extra columns. Their types come
  // from the join table model if there is one.
  static relationMappings = defineRelations(() => ({
    users: {
      relation: Model.ManyToManyRelation,
      modelClass: User,
      join: {
        from: 'courses.id',
        through: {
          modelClass: CourseUser,
          from: 'courseUsers.courseId',
          to: 'courseUsers.userId',
          extra: ['role', 'joinedAt'],
        },
        to: 'users.id',
      },
    },
    admins: {
      relation: Model.ManyToManyRelation,
      modelClass: User,
      join: {
        from: 'courses.id',
        through: {
          from: 'courseUsers.courseId',
          to: 'courseUsers.userId',
          extra: { adminSince: 'joinedAt' },
        },
        to: 'users.id',
      },
    },
  }));
}

type UserModel = ModelInstance<typeof User>;
type PetModel = ModelInstance<typeof Pet>;
type CourseModel = ModelInstance<typeof Course>;

async () => {
  // Query results only have the relations the query loaded.
  const row = await User.query().findById(1).throwIfNotFound();
  expectType<ModelRow<UserModel>>()(row);
  // @ts-expect-error
  row.pets;
  // Rows can be used where the model is expected.
  const asModel: UserModel = row;

  const user = User.fromJson({ name: 'Jennifer' });

  expectType<UserModel>()(user);
  expectType<PetModel[] | undefined>()(user.pets);
  expectType<UserModel | null | undefined>()(user.mom);
  expectType<CourseModel[] | undefined>()(user.courses);
  expectType<CourseModel | null | undefined>()(user.firstCourse);
  expectType<Model[] | undefined>()(user.webhooks);
  expectType<Model | null | undefined>()(user.required);

  // The related models have their inferred relations too.
  expectType<UserModel | null | undefined>()(user.pets?.[0].owner);
  expectType<string | undefined>()(user.pets?.[0].owner?.mom?.name);

  // Extra columns of many-to-many relations.
  const course = Course.fromJson({});
  expectType<(UserModel & { role: 'admin' | 'member'; joinedAt: Date })[] | undefined>()(
    course.users,
  );
  expectType<(UserModel & { adminSince: unknown })[] | undefined>()(course.admins);

  // @ts-expect-error
  user.notARelation;
};

// Relations aren't columns.
type _1 = Expect<Equal<ModelProps<UserModel>, 'id' | 'name' | 'momId'>>;
type _2 = Expect<
  Equal<
    ModelRelations<UserModel>,
    'pets' | 'mom' | 'courses' | 'firstCourse' | 'webhooks' | 'required'
  >
>;

// `relatedQuery` uses the inferred relations and the related model's query builder.
async () => {
  expectType<ModelRow<PetModel>[]>()(await User.relatedQuery('pets').for(1).active());
  expectType<ModelRow<PetModel> | undefined>()(
    await User.relatedQuery('pets').for(1).active().first(),
  );
  expectType<ModelRow<UserModel>[]>()(await Pet.relatedQuery('owner').for(1));
  expectType<(ModelRow<UserModel> & { role: 'admin' | 'member'; joinedAt: Date })[]>()(
    await Course.relatedQuery('users').for(1),
  );
  expectType<ModelRow<Model>[]>()(await User.relatedQuery('webhooks').for(1));

  // @ts-expect-error
  User.relatedQuery('nope');

  // `$relatedQuery()` of models fetched from the database is typed too.
  const user = await User.query().findById(1).throwIfNotFound();
  expectType<ModelRow<PetModel>[]>()(await user.$relatedQuery('pets').active());

  // `fromJson()` too.
  expectType<UserModel>()(User.fromJson({ name: 'Jennifer' }));
};

// Models can still declare relation properties. The declared types are used.
class Owner extends BaseModel {
  pets?: Pet[];

  static relationMappings = () => ({
    pets: {
      relation: Model.HasManyRelation,
      modelClass: Pet,
      join: { from: 'owners.id', to: 'pets.ownerId' },
    },
  });
}

() => {
  const owner = Owner.fromJson({});
  expectType<Pet[] | undefined>()(owner.pets);
};

// Annotated relation mappings can't be inferred. The declared properties are used.
class Annotated extends BaseModel {
  pets?: Pet[];

  static relationMappings: RelationMappingsThunk = () => ({
    pets: {
      relation: Model.HasManyRelation,
      modelClass: Pet,
      join: { from: 'annotated.id', to: 'pets.ownerId' },
    },
  });
}

async () => {
  const annotated = await Annotated.query().findById(1).throwIfNotFound();
  type _ = Expect<Equal<typeof annotated, ModelRow<Annotated>>>;
};

// To get the relations for instances that aren't created by objection (like
// `new Organization()` or `this` in instance methods), add one line.
class Organization extends BaseModel {
  id!: number;

  static relationMappings = () => ({
    members: {
      relation: Model.HasManyRelation,
      modelClass: User,
      join: { from: 'organizations.id', to: 'users.organizationId' },
    },
  });

  memberNames() {
    return (this.members ?? []).map((it) => it.name);
  }
}

interface Organization extends RelationsOf<typeof Organization> {}

() => {
  const organization = new Organization();
  expectType<UserModel[] | undefined>()(organization.members);
  expectType<string[]>()(organization.memberNames());
};

// The mappings of `defineRelations()` and `as const` are readonly. The relations aren't.
class Department extends BaseModel {
  id!: number;

  static relationMappings = defineRelations(() => ({
    members: {
      relation: Model.HasManyRelation,
      modelClass: User,
      join: { from: 'departments.id', to: 'users.departmentId' },
    },
  }));
}

interface Department extends RelationsOf<typeof Department> {}

class Team extends BaseModel {
  id!: number;

  static relationMappings = {
    lead: {
      relation: Model.BelongsToOneRelation,
      modelClass: User,
      join: { from: 'teams.leadId', to: 'users.id' },
    },
  } as const;
}

interface Team extends RelationsOf<typeof Team> {}

(department: Department, team: Team) => {
  expectType<UserModel[] | undefined>()(department.members);
  expectType<UserModel | null | undefined>()(team.lead);

  department.members = [];
  department.members = undefined;
  team.lead = null;
};

async () => {
  const department = await Department.query()
    .findById(1)
    .withGraphFetched('members')
    .throwIfNotFound();
  department.members = [];
};
