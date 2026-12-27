-- Границы посадки на сервере. Сохранённые стеки и расчёты от них не зависят.
ALTER TABLE server_economy
  ADD COLUMN poker_buy_in_min integer NOT NULL DEFAULT 100,
  ADD COLUMN poker_buy_in_max integer NOT NULL DEFAULT 15000,
  ADD CONSTRAINT poker_buy_in_range CHECK (
    poker_buy_in_min >= 100 AND poker_buy_in_min <= poker_buy_in_max AND poker_buy_in_max <= 15000
  );
