import { BaseModel } from './BaseModel.ts';

// The join table of the cast. The models don't query it themselves: it's the
// `through.modelClass` of `Movie.actors` and `Person.actedIn`, which gives
// the extra columns (`characterName`, `billingOrder`) their types.
export class MovieActor extends BaseModel {
  static tableName = 'movie_actors';
  static idColumn = ['movieId', 'personId'];

  declare movieId: number;
  declare personId: number;
  declare characterName: string | null;
  declare billingOrder: number | null;
}
