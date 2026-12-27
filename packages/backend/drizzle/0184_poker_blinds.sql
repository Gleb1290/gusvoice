-- Все ранее открытые и рассчитанные раздачи игрались с большим блайндом 10.
-- Каждая новая рука фиксирует собственный потолок комиссии до первой ставки.
ALTER TABLE poker_hands
  ADD COLUMN big_blind integer NOT NULL DEFAULT 10 CHECK (big_blind IN (10, 20, 30, 50, 100, 150)),
  DROP CONSTRAINT poker_hands_fee_check,
  ADD CONSTRAINT poker_hands_fee_check CHECK (fee BETWEEN 0 AND 3 * big_blind);
