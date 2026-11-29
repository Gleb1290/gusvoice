ALTER TABLE roles ADD COLUMN economy_for_humans_only boolean NOT NULL DEFAULT false;

-- Переносим доступ, который люди раньше получали через ADMINISTRATOR, в существующий бит 26.
-- Это касается и системных ролей. Метка сохраняет прежний доступ ботов по таким общим ролям:
-- боты не получали неявные права администратора. Уже явно выданные права не меняем.
UPDATE roles
   SET permissions = (permissions::numeric + 67108864)::text,
       economy_for_humans_only = true
 WHERE mod(div(permissions::numeric, 4096), 2) = 1
   AND mod(div(permissions::numeric, 67108864), 2) = 0
   AND managed_bot_id IS NULL;

-- Монеты не выдаются по цепочке самовыдачи. Сами назначения участников сохраняются.
UPDATE roles
   SET members_can_assign = false
 WHERE members_can_assign AND mod(div(permissions::numeric, 67108864), 2) = 1;
