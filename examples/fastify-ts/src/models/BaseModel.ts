import { Model } from '@abedmurrar/objection';

// The base class of the models.
export class BaseModel extends Model {
  // `first()` adds `LIMIT 1` to the SQL, so the database stops at one row.
  static useLimitInFirst = true;
}
