import { homeEntry, type Instance } from './configRules';
import { belongsToAccount } from './connectionRules';

/** У звонка сохраняются только идентификаторы. Профиль гостя и его локальный id могут меняться. */
export type CallHome = { id: string; userId: string; here: boolean };

/** undefined — классический клиент или веб без реестра. null — запись есть, но её владельца подтвердить нельзя. */
export function resolveCallHome(registry: readonly Instance[], active: string | null): CallHome | null | undefined {
  if (!registry.length && !active) return undefined;
  const selected = registry.find((record) => record.id === active);
  const home = homeEntry(registry, active);
  if (!selected || !home?.userId || !belongsToAccount(selected, home)) return null;
  return { id: home.id, userId: home.userId, here: home.id === active };
}

export function sameCallHome(a: CallHome | undefined, b: CallHome | null | undefined): boolean {
  return b !== null && a?.id === b?.id && a?.userId === b?.userId;
}

export function acceptsCallSource(home: CallHome | null | undefined, source?: string): boolean {
  if (home === undefined) return true;
  return !!home && (source === undefined ? home.here : source === home.id);
}
