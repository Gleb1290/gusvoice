import type { User } from '@gusvoice/shared';
import { memberAddress } from './dmRules';
export { memberAddress };

type Account = Pick<User, 'username' | 'homeInstance'>;
type Member = { user: Account & Pick<User, 'id' | 'displayName'>; nickname?: string | null };

function nameKey(value: string) {
  return value.normalize('NFKC').replace(/\p{Cf}/gu, '').trim().replace(/\s+/gu, ' ').toLowerCase();
}

/** Один проход по новому снимку ростера на чат, голос и список людей.
 * Совпадение имени влияет только на отображение, никогда на адресацию. */
const collisions = new WeakMap<readonly Member[], Map<string, Account>>();
export function memberDisambiguator(members: readonly Member[], userId: string, localDomain?: string): string | null {
  let matches = collisions.get(members);
  if (!matches) {
    matches = new Map<string, Account>();
    const first = new Map<string, Member['user']>();
    for (const { user, nickname } of members) {
      const key = nameKey(nickname || user.displayName);
      const other = first.get(key);
      if (!other) first.set(key, user);
      else if (other.id !== user.id) {
        matches.set(other.id, other);
        matches.set(user.id, user);
      }
    }
    collisions.set(members, matches);
  }
  const user = matches.get(userId);
  return user ? memberAddress(user, localDomain) : null;
}
