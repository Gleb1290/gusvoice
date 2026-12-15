import { useEffect, useState } from 'react';
import { DIE_FACE_ROT, PIP_CELLS, type DuelSide } from '../duelRules';
import { Avatar } from './Avatar';
import { CabinBird } from './CabinBird';

/** One decorative layer between the two seats. No game state, input handlers or animation loop. */
export function CabinScenery() {
  return (
    <div className="dc-scenery" aria-hidden="true">
      <div className="dc-room">
        <div className="dc-windows">
          <div className="dc-harbour">
            <i className="dc-beacon" />
            <i className="dc-sloop" />
            <i className="dc-glitter" />
          </div>
        </div>
        <i className="dc-lamplight" />
      </div>
      <i className="dc-lamp port" /><i className="dc-lamp starboard" />
      <i className="dc-compass" />
    </div>
  );
}

type DuelistArt = { goose: string; sash: string };
let duelistArt: DuelistArt | null = null;
let duelistLoad: Promise<DuelistArt | null> | null = null;
function useDuelistArt(): DuelistArt | null {
  const [url, setUrl] = useState(duelistArt);
  useEffect(() => {
    if (url) return;
    let alive = true;
    duelistLoad ??= Promise.all([import('../assets/duel/duelist.png'), import('../assets/duel/duelist-sash.png')]).then(
      ([g, s]) => (duelistArt = { goose: g.default, sash: s.default }),
      () => null,
    );
    void duelistLoad.then((u) => {
      if (alive && u) setUrl(u);
    });
    return () => {
      alive = false;
    };
  }, [url]);
  return url;
}

export function Duelist({
  side,
  who,
  phone,
  mine,
  won,
  lost,
  cabin = false,
}: {
  side: DuelSide;
  who: { name: string; avatar: string | null };
  phone: boolean;
  mine: boolean;
  won: boolean;
  lost: boolean;
  cabin?: boolean;
}) {
  const art = useDuelistArt();
  return (
    <span className={`dc-figure ${side}${mine ? ' me' : ''}${won ? ' won' : ''}${lost ? ' lost' : ''}`}>
      <span className="dc-goose" aria-hidden="true">
        {cabin && art && <CabinBird portrait={art.goose} blue={side === 'target'} />}
        {!cabin && art && <img src={art.goose} alt="" draggable={false} />}
        {!cabin && art && side === 'target' && <img className="dc-sash" src={art.sash} alt="" draggable={false} />}
      </span>
      <span className="dc-badge">
        <Avatar url={who.avatar} name={who.name} size={phone ? 28 : 36} />
      </span>
    </span>
  );
}

// Освещение следует за ориентацией куба после DIE_FACE_ROT.
// Противоположные грани дают 7 при любом повороте.
function diePlane(front: number, face: number) {
  const top = front === 3 ? 6 : front === 4 ? 1 : 3;
  const right = front === 2 ? 6 : front === 5 ? 1 : front === 6 ? 5 : 2;
  if (face === front || face === 7 - front) return face === front ? 'front' : 'back';
  if (face === top || face === 7 - top) return face === top ? 'top' : 'bottom';
  return face === right ? 'right' : 'left';
}

export function Die({ v, rolling, stale }: { v: number | null; rolling: boolean; stale?: boolean }) {
  return (
    <span className={`dc-die${v === null ? ' unknown' : ''}${stale ? ' stale' : ''}`} aria-hidden="true">
      <span className={`dc-tumble${rolling ? ' rolling' : ''}`}>
        <span className="dc-cube" style={{ transform: DIE_FACE_ROT[v ?? 1] }}>
          {[1, 2, 3, 4, 5, 6].map((f) => (
            <span key={f} className={`dc-face f${f}`} data-plane={v === null ? undefined : diePlane(v, f)}>
              {v !== null && PIP_CELLS[f].map((c) => <i key={c} className={`p${c}`} />)}
            </span>
          ))}
        </span>
      </span>
    </span>
  );
}
