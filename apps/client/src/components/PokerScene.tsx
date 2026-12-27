import { useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { useGameWindow } from './GameWindow';
import { mountLiveTable } from './poker/liveTable';
import { pokerTransport } from './poker/pokerTransport';
import { mountTable } from './poker/table';
import markup from './poker/table.html?raw';
import styles from './poker/table.css?inline';

type Props = { serverId: string; channelId?: string };

/** Отдельное дерево изолирует стили и идентификаторы сцены. При переходе
 * в PiP двигается существующий стол, включая ещё не подтверждённую ставку. */
export default function PokerScene({ serverId, channelId }: Props) {
  const { host } = useGameWindow();
  const element = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof mountTable> | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (unavailable) return;
    const target = element.current!;
    const root = target.shadowRoot ?? target.attachShadow({ mode: 'open' });
    const owner = () => target.ownerDocument.defaultView ?? window;
    function populate() {
      const css = target.ownerDocument.createElement('style');
      css.textContent = styles;
      const shell = target.ownerDocument.createElement('div');
      shell.className = 'shell';
      shell.innerHTML = markup;
      root.replaceChildren(css, shell);
    }
    const dispose = () => {
      scene.current?.dispose();
      scene.current = null;
      root.replaceChildren();
    };
    if (!channelId) {
      populate();
      scene.current = mountTable(root, owner());
      return dispose;
    }

    let live: ReturnType<typeof mountLiveTable> | undefined;
    const status = (text: string) => {
      const message = target.ownerDocument.createElement('p');
      message.setAttribute('role', 'status');
      message.textContent = text;
      root.replaceChildren(message);
    };
    status('Готовим стол…');
    const transport = pokerTransport(serverId, channelId, (view) => {
      if (!live) {
        populate();
        live = mountLiveTable(root, owner(), transport.send, () => {
          useStore.getState().openActivities({ serverId, view: 'poker' });
        });
        scene.current = live;
      }
      live.update(view);
    }, (reason) => {
      // Не оставляем на экране старые карты и диалог ставки при потере связи или прав.
      dispose();
      live = undefined;
      if (reason === 'retrying') status('Восстанавливаем связь со столом…');
      else if (reason === 'voice') setUnavailable('Сервер пока не видит вас в этом голосовом канале. Проверьте подключение к голосу.');
      else if (reason === 'session') setUnavailable('Проверьте, что вы вошли в свою учётную запись на этом сервере.');
      else setUnavailable('Проверьте доступ к голосовому каналу. В «Моём кошельке» на этом сервере откройте «Настройки участия» и убедитесь, что игры включены.');
    });
    return () => {
      transport.close();
      dispose();
    };
  }, [serverId, channelId, unavailable]);
  useLayoutEffect(() => {
    scene.current?.moveTo(host);
  }, [host]);
  if (unavailable) return (
    <section className="game-panel-loading">
      <div className="poker-unavailable">
        <h3>Стол недоступен</h3>
        <p role="status">{unavailable}</p>
        <button type="button" className="btn primary" onClick={() => setUnavailable(null)}>Проверить снова</button>
      </div>
    </section>
  );
  return <div ref={element} className="poker-scene" />;
}
