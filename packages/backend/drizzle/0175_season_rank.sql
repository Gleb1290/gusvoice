-- Сохраняем звание, которое до появления сезонных званий выдавалось на уровне 33.
ALTER TABLE coin_balances ADD COLUMN legacy_goose_title boolean NOT NULL DEFAULT false;
UPDATE coin_balances SET legacy_goose_title = true WHERE earned_total >= 43560;

-- Кошелёк и карточка участника читают полученные за разные сезоны звания.
ALTER TABLE season_results ADD COLUMN rank_title text;
-- Снимок первой шкалы для сезонов, уже закрытых прежним сервером.
UPDATE season_results SET rank_title = CASE
  WHEN earned >= 90000 THEN 'Тот самый Гусь'
  WHEN earned >= 32000 THEN 'Легенда стаи'
  WHEN earned >= 20000 THEN 'Старейшина'
  WHEN earned >= 12000 THEN 'Вожак'
  WHEN earned >= 6000 THEN 'Матёрый гусь'
  WHEN earned >= 2500 THEN 'Свой в стае'
  WHEN earned >= 500 THEN 'Гусёнок'
  ELSE 'Птенец'
END;
CREATE INDEX season_results_user_history_idx ON season_results (server_id, user_id, frozen_at);
