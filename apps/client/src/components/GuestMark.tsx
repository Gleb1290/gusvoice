import type { ServerMemberInfo, User } from '@gusvoice/shared';
import { useMemo } from 'react';
import { useStore } from '../store';
import { guestHomeResolver, memberDisambiguator } from '../rosterResolvers';
import { Icon } from './Icon';

type Home = NonNullable<User['homeInstance']>;

/** Происхождение для профиля, жалоб и модерации. В обычной ленте различаем только тёзок. */
export function useGuestHome(): (userId: string | undefined) => Home | null {
  const members = useStore((s) => s.members);
  // Стабильная функция и поиск по словарю — ради `memo`-строк ленты (фаза 0.4 ЛС, 30.09), как `useAnimatedAvatarUrl`.
  return useMemo(() => {
    return guestHomeResolver(members);
  }, [members]);
}

export function guestHomeLabel(home: Home): string {
  return home.name?.trim() || home.domain || 'другой инстанс';
}

export function useMemberAddress() {
  const members = useStore((s) => s.members);
  return useMemo(() => (userId: string) => memberDisambiguator(members, userId), [members]);
}

type Props = { home: Home | null | undefined; size?: number }
  | { address: string | null; line?: boolean }
  | { members: readonly ServerMemberInfo[]; userId: string; line: true };

export function GuestMark(props: Props) {
  if (!('home' in props)) {
    const address = 'address' in props ? props.address : memberDisambiguator(props.members, props.userId);
    if (!address) return null;
    return (
      <bdi dir="ltr" className="muted" title={address} style={{
        display: props.line ? 'block' : 'inline', fontSize: 12, fontWeight: 500,
        whiteSpace: 'normal', overflowWrap: 'anywhere', marginInlineStart: props.line ? 0 : 4,
      }}>{address}</bdi>
    );
  }
  const { home, size = 12 } = props;
  if (!home) return null;
  const label = home.domain || 'Адрес не подтверждён';
  return (
    <span className="muted" style={{ fontSize: size }} title={guestHomeLabel(home)}>
      {' '}<bdi dir="ltr">{label}</bdi>
    </span>
  );
}

/** Развёрнутая подпись — для карточки профиля и шторки, где место есть и объяснение уместно. */
export function GuestLine({ home }: { home: Home | null | undefined }) {
  if (!home) return null;
  return (
    <div className="guest-line">
      <Icon name="globe" size={12} /> с инстанса «{guestHomeLabel(home)}»
      {home.domain && home.domain !== guestHomeLabel(home) && <span className="muted"> · {home.domain}</span>}
      {!home.domain && <strong> · Адрес не подтверждён</strong>}
    </div>
  );
}
