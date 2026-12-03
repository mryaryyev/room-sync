import { AccessScope } from './access.enum';

/** Who is calling: the token's name (or "anonymous") and its scope. */
export interface Access {
  name: string;
  scope: AccessScope;
}
