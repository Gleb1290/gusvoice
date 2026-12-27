-- Покер #292. Только посадка и выход двигают кошелёк. За столом баланс включает
-- фишки текущей раздачи до её окончательного расчёта. Один игрок занимает одно место на сервере.
CREATE TABLE IF NOT EXISTS poker_hands (
  server_id text NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  channel_id text NOT NULL,
  round_id text NOT NULL,
  started_at timestamptz NOT NULL,
  settled_at timestamptz,
  fee integer CHECK (fee BETWEEN 0 AND 30),
  cancelled boolean NOT NULL DEFAULT false,
  PRIMARY KEY (server_id, channel_id, round_id),
  CHECK ((settled_at IS NULL) = (fee IS NULL)),
  CHECK (NOT cancelled OR (fee IS NOT NULL AND fee = 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS poker_hands_live_uq
  ON poker_hands (server_id, channel_id) WHERE settled_at IS NULL;

-- Не каскадировать удаление канала в фишки. После закрытия канала они нужны для возврата.
-- Удаление активного кошелька возможно только после расчёта и возврата за столом.
CREATE TABLE IF NOT EXISTS poker_funds (
  server_id text NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  channel_id text NOT NULL,
  user_id text NOT NULL,
  balance integer NOT NULL CHECK (balance >= 0),
  risk integer NOT NULL DEFAULT 0 CHECK (risk >= 0 AND risk <= balance),
  round_id text,
  PRIMARY KEY (server_id, user_id),
  FOREIGN KEY (server_id, user_id) REFERENCES coin_balances (server_id, user_id),
  FOREIGN KEY (server_id, channel_id, round_id) REFERENCES poker_hands (server_id, channel_id, round_id),
  CHECK ((round_id IS NULL) = (risk = 0))
);
CREATE INDEX IF NOT EXISTS poker_funds_channel_idx ON poker_funds (server_id, channel_id);

-- net уже учитывает выплаты, возврат неуравнённой ставки и комиссию.
CREATE TABLE IF NOT EXISTS poker_results (
  server_id text NOT NULL,
  channel_id text NOT NULL,
  round_id text NOT NULL,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  risk integer NOT NULL CHECK (risk > 0),
  net integer NOT NULL CHECK (net >= -risk),
  settled_at timestamptz NOT NULL,
  PRIMARY KEY (server_id, channel_id, round_id, user_id),
  FOREIGN KEY (server_id, channel_id, round_id)
    REFERENCES poker_hands (server_id, channel_id, round_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS poker_results_day_idx ON poker_results (server_id, user_id, settled_at);

-- Повтор одного запроса не порождает второго списания или вывода.
CREATE UNIQUE INDEX IF NOT EXISTS coin_ledger_poker_once_uq
  ON coin_ledger (server_id, user_id, (data->>'channelId'), (data->>'opId'), reason)
  WHERE reason IN ('poker.buyin', 'poker.cashout');
