/** A December edition grows by complete Moscow days. On 1 January it becomes the previous year's final edition. */
const dayMs = 86_400_000;
const moscow = 3 * 3_600_000;

export function reviewPeriod(now: Date) {
  const local = new Date(now.getTime() + moscow);
  const year = local.getUTCFullYear() - Number(local.getUTCMonth() !== 11);
  const start = Date.UTC(year, 0, 1) - moscow;
  const stop = Date.UTC(year + 1, 0, 1) - moscow;
  const end = Math.min(stop, Math.floor(local.getTime() / dayMs) * dayMs - moscow);
  return { year, start, end, through: new Date(end - 1 + moscow).toISOString().slice(0, 10), final: end === stop };
}

export function emptyReview() {
  return {
    seconds: 0, sharing: 0, company: 0, regular: 0,
    days: {} as Record<string, { s: number; c: number }>,
    hours: Array<number>(24).fill(0),
    first: null as { date: string; hour: number } | null,
    goose: 0, firstGoose: null as string | null,
    rounds: 0, bets: 0, hits: 0, firstWheel: null as string | null,
  };
}

type Stats = ReturnType<typeof emptyReview>;
export type ReviewMember = { id: string; hidden: boolean; coins: boolean; games: boolean };
type Sample = [string, number, boolean];
export type VoiceGroup = {
  day: string;
  hour: number;
  channel: string;
  samples: Sample[];
  repetitions: number;
};

function credit(stats: Stats, group: VoiceGroup, seconds: number, company: boolean, screen: boolean) {
  const day = stats.days[group.day] ??= { s: 0, c: 0 };
  stats.seconds += seconds;
  stats.hours[group.hour] += seconds;
  day.s += seconds;
  if (screen) stats.sharing += seconds;
  if (company) {
    stats.company += seconds;
    day.c += seconds;
  }
}

type Pair = { last?: string; days: number; seconds: number; met: boolean };
function together(pair: Pair, day: string, seconds: number): boolean {
  if (pair.met) return false;
  if (day !== pair.last) {
    pair.last = day;
    pair.days++;
  }
  pair.seconds += seconds;
  pair.met = pair.seconds >= 3600 && pair.days >= 3;
  return pair.met;
}

const pair = (): Pair => ({ days: 0, seconds: 0, met: false });

/** Ordered batches. Peer identifiers are used only during this fold and never enter a snapshot. */
export function reviewTotals(members: ReviewMember[], publicRooms: Set<string>) {
  const people = new Map(members.filter(m => !m.hidden).map(m => [m.id, { ...emptyReview(), gamesHidden: !m.games }]));
  const team = { ...emptyReview(), users: 0, hunters: 0, players: 0 };
  const speakers = new Set<string>();
  const regulars = new Set<string>();
  const pairs = new Map<string, Map<string, { personal: Pair; public: Pair }>>();

  function voice(group: VoiceGroup) {
    const visible = publicRooms.has(group.channel);
    const room = group.samples.filter(([id]) => people.has(id));
    for (let i = 0; i < room.length; i++) {
      const [id, seconds, screen] = room[i];
      const me = people.get(id)!;
      me.first ??= { date: group.day, hour: group.hour };
      credit(me, group, seconds * group.repetitions, room.length > 1, screen);
      if (visible) {
        speakers.add(id);
        credit(team, group, seconds * group.repetitions, room.length > 1, screen);
      }
      for (let j = i + 1; j < room.length; j++) {
        const [other, duration] = room[j];
        const overlap = Math.min(seconds, duration) * group.repetitions;
        let peers = pairs.get(id);
        if (!peers) pairs.set(id, peers = new Map());
        let entry = peers.get(other);
        if (!entry) peers.set(other, entry = { personal: pair(), public: pair() });
        if (together(entry.personal, group.day, overlap)) {
          me.regular++;
          people.get(other)!.regular++;
        }
        if (visible && together(entry.public, group.day, overlap)) {
          regulars.add(id);
          regulars.add(other);
        }
      }
    }
  }

  function result() {
    // Voice, catches and games need independent cohorts, including when there are no public voice samples.
    const shared = speakers.size >= 3
      ? { ...team, users: speakers.size, regular: regulars.size }
      : { ...emptyReview(), users: 0, hunters: 0, players: 0 };
    if (team.hunters >= 3) Object.assign(shared, { goose: team.goose, hunters: team.hunters });
    else Object.assign(shared, { goose: 0, hunters: 0 });
    if (team.players >= 3) Object.assign(shared, { rounds: team.rounds, bets: team.bets, hits: team.hits, players: team.players });
    else Object.assign(shared, { rounds: 0, bets: 0, hits: 0, players: 0 });
    return { team: shared, people };
  }

  return { voice, people, team, result };
}
