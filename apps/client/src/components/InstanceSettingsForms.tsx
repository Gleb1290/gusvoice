import type { AdminInstanceSettings, DmPolicy, RegistrationPolicy } from '@gusvoice/shared';
import { useEffect, useRef, useState } from 'react';
import { adminApi } from '../adminApi';
import { LOCAL_NAME_FED_HINT } from '../fedOverview';
import { toast, toastError } from '../toast';
import { InstanceUpdateCard } from './InstanceUpdateCard';
import { Toggle } from './Toggle';

/**
 * Настройки инстанса: название, иконка, кто может регистрироваться (#142), кто может начать личную переписку (05.10,
 * только вкладка админ-панели). Одни и те же куски показывает мастер установки и вкладка «Инстанс» админ-панели.
 */

const POLICY_CARDS: { value: RegistrationPolicy; title: string; text: string; recommended?: boolean }[] = [
  {
    value: 'approval',
    title: 'Все, но с вашим одобрением',
    text: 'Зарегистрироваться может любой, а войти — только после того, как вы одобрите аккаунт в админ-панели.',
    recommended: true,
  },
  {
    value: 'invite',
    title: 'Только по приглашению',
    text: 'Аккаунт создаётся только с кодом приглашения на один из серверов. Без кода регистрация закрыта.',
  },
  {
    value: 'open',
    title: 'Все желающие',
    text: 'Любой, кто откроет сайт, сразу создаёт аккаунт и входит. Подходит, если адрес знают только свои.',
  },
];

export function RegistrationPolicyPicker({
  value,
  onChange,
  smtpConfigured,
}: {
  value: RegistrationPolicy;
  onChange: (p: RegistrationPolicy) => void;
  smtpConfigured: boolean;
}) {
  return (
    <div className="reg-policy" role="radiogroup" aria-label="Кто может регистрироваться">
      {POLICY_CARDS.map((c) => (
        <label key={c.value} className={`reg-card${value === c.value ? ' selected' : ''}`}>
          <input
            type="radio"
            name="registration-policy"
            value={c.value}
            checked={value === c.value}
            onChange={() => onChange(c.value)}
          />
          <span className="reg-card-dot" aria-hidden="true" />
          <span className="reg-card-body">
            <span className="reg-card-title">
              {c.title}
              {c.recommended && <span className="reg-card-chip">рекомендуем</span>}
            </span>
            <span className="reg-card-text">{c.text}</span>
          </span>
        </label>
      ))}
      {!smtpConfigured && (
        <div className="reg-policy-note">
          Почта не настроена, поэтому при любом выборе каждую регистрацию подтверждаете вы — код на почту
          отправить некуда.
        </div>
      )}
    </div>
  );
}

/** Кто может начать личную переписку (05.10, `dmPolicy`; нет настройки — `shared`). Карточки — те же, что у регистрации. */
const DM_POLICY_CARDS: { value: DmPolicy; title: string; text: string }[] = [
  {
    value: 'shared',
    title: 'Участники общего сервера',
    text: 'Написать первым можно только тому, с кем есть общий сервер. Уже начатые переписки продолжаются при любом выборе.',
  },
  {
    value: 'anyone',
    title: 'Все на этом сервере GusVoice',
    text:
      'Любого человека можно найти по @имени и написать ему. Защита: не больше 10 новых переписок в час с незнакомыми, ' +
      'у получателя переписка появляется только с первым сообщением, блокировка работает.',
  },
];

/**
 * Э1 ЛС между инстансами (#141, Ф6, решение владельца 12.10): кто из людей СВЯЗАННЫХ инстансов может первым написать нашим.
 * Решает наш инстанс как дом получателя; нет настройки — «только общий сервер». Карточки — те же, что у `DmPolicyPicker`.
 */
const FED_DM_POLICY_CARDS: { value: 'shared' | 'anyone'; title: string; text: string }[] = [
  {
    value: 'shared',
    title: 'Только с общего сервера',
    text: 'Человек другого инстанса может написать первым, только если у вас есть общий сервер. Отвечать и писать самим можно всегда.',
  },
  {
    value: 'anyone',
    title: 'Все со связанных инстансов',
    text:
      'Написать первым может любой человек связанного инстанса. Защита: не больше 10 новых переписок в час от одного человека, ' +
      'плашка «незнакомец» с кнопками «Заблокировать» и «Пожаловаться», блокировка работает.',
  },
];

export function FedDmPolicyPicker({ value, onChange }: { value: 'shared' | 'anyone'; onChange: (p: 'shared' | 'anyone') => void }) {
  return (
    <div className="reg-policy" role="radiogroup" aria-label="Кто может начать переписку с людьми других инстансов">
      {FED_DM_POLICY_CARDS.map((c) => (
        <label key={c.value} className={`reg-card${value === c.value ? ' selected' : ''}`}>
          <input type="radio" name="fed-dm-policy" value={c.value} checked={value === c.value} onChange={() => onChange(c.value)} />
          <span className="reg-card-dot" aria-hidden="true" />
          <span className="reg-card-body">
            <span className="reg-card-title">{c.title}</span>
            <span className="reg-card-text">{c.text}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

export function DmPolicyPicker({ value, onChange }: { value: DmPolicy; onChange: (p: DmPolicy) => void }) {
  return (
    <div className="reg-policy" role="radiogroup" aria-label="Кто может начать личную переписку">
      {DM_POLICY_CARDS.map((c) => (
        <label key={c.value} className={`reg-card${value === c.value ? ' selected' : ''}`}>
          <input
            type="radio"
            name="dm-policy"
            value={c.value}
            checked={value === c.value}
            onChange={() => onChange(c.value)}
          />
          <span className="reg-card-dot" aria-hidden="true" />
          <span className="reg-card-body">
            <span className="reg-card-title">{c.title}</span>
            <span className="reg-card-text">{c.text}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

/** Квадрат с иконкой инстанса (или первой буквой названия) и кнопками «Загрузить» / «Убрать». */
export function InstanceIconPicker({
  iconUrl,
  name,
  onChange,
}: {
  iconUrl: string | null;
  name: string;
  onChange: (iconUrl: string | null) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File) {
    setBusy(true);
    try {
      const r = await adminApi().adminUploadInstanceIcon(file);
      onChange(r.iconUrl);
    } catch (e) {
      toastError(e, 'Не удалось загрузить иконку');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await adminApi().adminDeleteInstanceIcon();
      onChange(null);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="inst-icon-row">
      <div className="inst-icon" aria-hidden="true">
        {iconUrl ? <img src={iconUrl} alt="" /> : <span>{(name.trim()[0] || 'G').toUpperCase()}</span>}
      </div>
      <div className="inst-icon-actions">
        <button type="button" className="settings-action" disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? 'Загружаем…' : iconUrl ? 'Заменить иконку' : 'Загрузить иконку'}
        </button>
        {iconUrl && (
          <button type="button" className="link" disabled={busy} onClick={() => void remove()}>
            Убрать
          </button>
        )}
        <span className="muted inst-icon-hint">PNG, JPEG, WebP или GIF, до 2 МБ</span>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void upload(f);
        }}
      />
    </div>
  );
}

/** Вкладка «Инстанс» админ-панели: то же, что шаги мастера, но в любой момент. */
export function InstanceSettingsPanel() {
  const [s, setS] = useState<AdminInstanceSettings | null>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadState, setLoadState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const mutationVersion = useRef(0);
  const name = nameDraft ?? s?.name ?? '';

  function reload() {
    setLoadState('loading');
    setAttempt((current) => current + 1);
  }

  useEffect(() => {
    let active = true;
    const version = mutationVersion.current;
    adminApi()
      .adminInstance()
      .then((settings) => {
        if (!active) return;
        // A successful write after this read began has newer data.
        if (mutationVersion.current === version) setS(settings);
        setLoadState('loaded');
      })
      .catch(() => { if (active) setLoadState('error'); });
    return () => { active = false; };
  }, [attempt]);

  /**
   * Федерация на этом инстансе поднята — тогда под названием подсказка, что у соседей оно ДРУГОЕ (#204). Не узнали
   * (сеть, старый бэкенд) — подсказки нет, как и было.
   */
  const [fedOn, setFedOn] = useState(false);
  useEffect(() => {
    adminApi()
      .instance()
      .then((i) => setFedOn(i.federation === true))
      .catch(() => {});
  }, []);

  if (!s) {
    if (loadState === 'error') {
      return (
        <div className="error">
          <p role="alert">Не удалось загрузить настройки инстанса.</p>
          <button type="button" onClick={reload}>Повторить</button>
        </div>
      );
    }
    return <div className="muted" role="status">Загружаем настройки инстанса…</div>;
  }

  async function save(patch: {
    name?: string | null;
    registration?: RegistrationPolicy;
    dmPolicy?: DmPolicy;
    fedDmPolicy?: 'shared' | 'anyone';
    yearReviewEnabled?: boolean;
  }) {
    setBusy(true);
    try {
      await adminApi().adminSetInstance(patch);
      mutationVersion.current++;
      setS((cur) => (cur ? { ...cur, ...patch } : cur));
      if (patch.yearReviewEnabled !== undefined) window.dispatchEvent(new CustomEvent('gv-year-review-changed'));
      if (patch.name !== undefined) setNameDraft((draft) => draft === nameDraft ? null : draft);
      toast('success', 'Сохранено');
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="smtp-form">
      <div className="smtp-actions">
        {loadState === 'loading' && <span className="muted" role="status">Обновляем настройки. Показаны последние загруженные данные.</span>}
        {loadState === 'error' && <span className="error" role="alert">Не удалось обновить настройки. Показаны последние загруженные данные.</span>}
        <button type="button" className="link" disabled={busy || loadState === 'loading'} onClick={reload}>
          {loadState === 'error' ? 'Повторить' : 'Обновить настройки'}
        </button>
      </div>
      <InstanceUpdateCard />
      <label className="field">
        <span>Название инстанса</span>
        <input value={name} maxLength={64} onChange={(e) => setNameDraft(e.target.value)} placeholder="Например, Гнездо" />
      </label>
      {fedOn && <p className="muted inst-name-hint">{LOCAL_NAME_FED_HINT}</p>}
      <div className="smtp-actions">
        <button
          type="button"
          className="auth-cta"
          disabled={busy || (name.trim() || null) === s.name}
          onClick={() => void save({ name: name.trim() || null })}
        >
          Сохранить название
        </button>
      </div>
      <InstanceIconPicker iconUrl={s.iconUrl} name={name} onChange={(iconUrl) => {
        mutationVersion.current++;
        setS((current) => current && { ...current, iconUrl });
      }} />
      <hr className="smtp-sep" />
      <div className="field">
        <span>Кто может регистрироваться</span>
      </div>
      <RegistrationPolicyPicker
        value={s.registration}
        smtpConfigured={s.smtpConfigured}
        onChange={(registration) => void save({ registration })}
      />
      {/* Бэкенд постарше поля не присылает — выбора нет: его ручка настройку не примет. */}
      {s.dmPolicy !== undefined && (
        <>
          <hr className="smtp-sep" />
          <div className="field">
            <span>Кто может начать личную переписку</span>
          </div>
          <DmPolicyPicker value={s.dmPolicy} onChange={(dmPolicy) => void save({ dmPolicy })} />
        </>
      )}
      {/* Э1 ЛС между инстансами (#141, Ф6): поле приходит, только пока у инстанса включён `FEDERATION_DM_ENABLED`. */}
      {s.fedDmPolicy !== undefined && (
        <>
          <hr className="smtp-sep" />
          <div className="field">
            <span>Кто может начать переписку с людьми других инстансов</span>
          </div>
          <FedDmPolicyPicker value={s.fedDmPolicy} onChange={(fedDmPolicy) => void save({ fedDmPolicy })} />
        </>
      )}
      {typeof s.yearReviewEnabled === 'boolean' && (
        <>
          <hr className="smtp-sep" />
          <div className="admin-bot-toggle">
            <span className="admin-bot-toggle-text">
              <strong id="year-review-title">Итоги года</strong>
              <span id="year-review-hint" className="muted">
                Участники всех серверов инстанса смогут открыть итоги над списком каналов. Для каждого сервера итоги считаются отдельно.
              </span>
            </span>
            <Toggle
              checked={s.yearReviewEnabled}
              disabled={busy || loadState === 'loading'}
              labelledBy="year-review-title"
              describedBy="year-review-hint"
              onChange={(yearReviewEnabled) => void save({ yearReviewEnabled })}
            />
          </div>
        </>
      )}
    </div>
  );
}
