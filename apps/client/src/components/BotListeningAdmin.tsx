import { useEffect, useRef, useState } from 'react';
import { adminApi } from '../adminApi';
import type { Api } from '../api';
import { toastError } from '../toast';
import { Toggle } from './Toggle';
import './botListening.css';

function isUnsupported(error: unknown) {
  const status = (error as { status?: number }).status;
  return status === 404 || status === 501;
}

export function AdminBotListening({ botId, name }: { botId: string; name: string }) {
  const client = adminApi();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [status, setStatus] = useState('');
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditAttempt, setAuditAttempt] = useState(0);
  const [audit, setAudit] = useState<Awaited<ReturnType<Api['adminBotListeningAudit']>>['entries'] | null>(null);
  const [auditError, setAuditError] = useState('');

  useEffect(() => {
    let active = true;
    setStatus('');
    void client.adminBotListening(botId).then((value) => {
      if (typeof value?.allowed !== 'boolean') throw new Error('Неизвестный ответ сервера');
      if (active) setAllowed(value.allowed);
    }).catch((error: unknown) => {
      if (active) setStatus(isUnsupported(error) ? 'Инстанс пока не поддерживает эту настройку.' : 'Не удалось прочитать разрешение.');
    });
    return () => { active = false; };
  }, [botId, client, attempt]);

  useEffect(() => {
    if (!auditOpen) return;
    let active = true;
    setAudit(null);
    setAuditError('');
    void client.adminBotListeningAudit(botId).then(({ entries }) => {
      if (active) setAudit(entries);
    }).catch((error: unknown) => {
      if (active) setAuditError(isUnsupported(error) ? 'Инстанс пока не поддерживает журнал доступа.' : 'Не удалось загрузить журнал.');
    });
    return () => { active = false; };
  }, [auditOpen, auditAttempt, botId, client]);

  async function save(next: boolean) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    try {
      await client.setAdminBotListening(botId, next);
      setAllowed(next);
      setAuditAttempt((n) => n + 1);
    } catch (error) {
      toastError(error, 'Не удалось изменить разрешение бота');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  if (allowed === null) return (
    <p role="status">{status || 'Загрузка…'} {status && <button type="button" onClick={() => setAttempt((n) => n + 1)}>Повторить</button>}</p>
  );
  return (
    <div className="bot-listening-choice">
      <div className="bot-listening-bot">
        <Toggle checked={allowed} disabled={saving} label={`Доступ к микрофонам для бота «${name}»`}
          onChange={(next) => void save(next)} />
        <span>{allowed ? 'Разрешён на инстансе' : 'Запрещён на инстансе'}</span>
      </div>
      <p className="muted">Чтобы бот получал звук, администратор сервера должен выбрать каналы, а участник должен дать согласие.</p>
      <button type="button" className="link" aria-expanded={auditOpen} onClick={() => setAuditOpen((open) => !open)}>
        Журнал доступа
      </button>
      {auditOpen && (
        <section aria-label="Журнал доступа к микрофонам">
          {auditError ? (
            <p role="status">{auditError} <button type="button" onClick={() => setAuditAttempt((n) => n + 1)}>Повторить</button></p>
          ) : audit === null ? (
            <p role="status">Загрузка…</p>
          ) : audit.length === 0 ? (
            <p className="muted">Изменений доступа пока нет.</p>
          ) : (
            <ul>
              {audit.map(({ id, actorId, allowed, createdAt }) => (
                <li key={id}>
                  <time dateTime={createdAt}>{new Date(createdAt).toLocaleString('ru-RU')}</time>
                  {' · '}{allowed ? 'Выдано разрешение' : 'Разрешение отозвано'}
                  {actorId && <div className="muted">ID администратора {actorId}</div>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
