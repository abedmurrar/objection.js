import { Model, ValidationError, type ConstraintFields } from '../../';

// `static constraintFields`.
class User extends Model {
  static tableName = 'users';

  static constraintFields = {
    users_email_unique: 'email',
    users_org_handle_unique: { fields: ['orgId', 'handle'], message: 'is taken' },
    users_age_check: ['age'],
  };
}

const fields: ConstraintFields | null = User.constraintFields;

// @ts-expect-error a field is a property name
class Bad extends Model {
  static constraintFields = { users_email_unique: 1 };
}

async function insert(): Promise<void> {
  try {
    await User.query().insert({});
  } catch (err) {
    if (err instanceof ValidationError) {
      const cause: unknown = err.cause;
      console.log(err.data, cause, fields, Bad);
    }
  }
}

insert();
