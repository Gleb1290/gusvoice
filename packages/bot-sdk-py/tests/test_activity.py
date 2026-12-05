import asyncio
import json
import unittest
from unittest.mock import patch

from _support import FakeOpener, success
from gusvoice_bot import AsyncClient, BotActivity, Client


START = 1_800_000_000


def activity(expires=START + 300):
    return {"text": "Ищет в каталоге", "kind": "custom", "expires_at": expires, "updated_at": START}


class Timer:
    def __init__(self, interval, function):
        self.interval = interval
        self.function = function
        self.daemon = False
        self.canceled = False

    def start(self):
        pass

    def cancel(self):
        self.canceled = True


class ActivityTests(unittest.TestCase):
    def setUp(self):
        self.now = START
        self.timers = []
        mock_time = patch("gusvoice_bot.client.time.time", lambda: self.now)
        mock_timer = patch("gusvoice_bot.client.threading.Timer", self.timer)
        mock_time.start()
        mock_timer.start()
        self.addCleanup(mock_time.stop)
        self.addCleanup(mock_timer.stop)

    def timer(self, interval, function):
        timer = Timer(interval, function)
        self.timers.append(timer)
        return timer

    def client(self, *steps):
        self.opener = FakeOpener(*steps)
        client = Client("test-token", "https://bot.example.test", discover=False, opener=self.opener)
        self.addCleanup(client.close)
        return client

    def calls(self):
        return [(request.full_url.rsplit("/", 1)[1], json.loads(request.data)) for request, _ in self.opener.requests]

    def tick(self, delay=30):
        self.now += delay
        timer = self.timers[-1]
        self.assertEqual(timer.interval, delay)
        self.assertTrue(timer.daemon)
        # Моделируем и callback, который уже проснулся к моменту cancel().
        timer.function()

    def test_проверяет_возможность_и_передаёт_новые_чат_действия(self):
        client = self.client(success({"features": ["activity"]}), success({}), *[success(True) for _ in range(4)])
        self.assertTrue(client.supports_feature("activity"))
        self.assertFalse(client.supports_feature("activity"))
        actions = ["typing", "record_voice", "upload_audio", "upload_document"]
        for action in actions:
            self.assertTrue(client.send_chat_action("dm", action))
        self.assertEqual(self.calls()[2:], [("sendChatAction", {"chat_id": "dm", "action": x}) for x in actions])

    def test_отдельные_методы_и_чтение_без_запуска_продления(self):
        client = self.client(success([]), success(True), success(True))
        self.assertEqual(client.get_my_activity(), [])
        self.assertEqual(BotActivity.__required_keys__, {"text", "kind", "expires_at", "updated_at"})
        self.assertEqual(self.timers, [])
        self.assertTrue(client.heartbeat_my_activity())
        self.assertTrue(client.clear_my_activity(all=True))
        self.assertEqual(self.calls(), [("getMyActivity", {}), ("heartbeatMyActivity", {}), ("clearMyActivity", {"all": True})])

    def test_один_heartbeat_для_нескольких_областей_и_отмена_после_очистки(self):
        client = self.client(success(activity()), success(activity()), success(True), success(True), success(True), success(True))
        self.assertEqual(client.set_my_activity("Ищет в каталоге", chat_id="voice", progress=10), activity())
        client.set_my_activity("Готов", server_id="server")
        self.assertEqual(len(self.timers), 1)
        self.tick()
        client.clear_my_activity(chat_id="voice")
        self.tick()
        client.clear_my_activity(all=True)
        self.tick()
        expected = [
            ("setMyActivity", {"text": "Ищет в каталоге", "chat_id": "voice", "progress": 10}),
            ("setMyActivity", {"text": "Готов", "server_id": "server"}),
            ("heartbeatMyActivity", {}), ("clearMyActivity", {"chat_id": "voice"}),
            ("heartbeatMyActivity", {}), ("clearMyActivity", {"all": True}),
        ]
        self.assertEqual(self.calls(), expected)
        self.assertTrue(self.timers[-1].canceled)

    def test_истечение_статуса_останавливает_продление(self):
        client = self.client(success(activity(START + 29)))
        client.set_my_activity("Скоро закончит")
        self.tick()
        self.assertEqual(self.calls(), [("setMyActivity", {"text": "Скоро закончит"})])
        self.assertEqual(len(self.timers), 1)

    def test_после_рестарта_продление_только_для_живого_статуса(self):
        statuses = [activity(START), {**activity(), "server_id": "server", "chat_id": "voice"}]
        client = self.client(success(statuses), success(True), success(True))
        self.assertEqual(client.get_my_activity(), statuses)
        self.tick(0)
        client.clear_my_activity(chat_id="voice")
        self.tick()
        self.assertEqual(self.calls(), [("getMyActivity", {}), ("heartbeatMyActivity", {}), ("clearMyActivity", {"chat_id": "voice"})])

    def test_закрытие_отменяет_таймер_и_запрещает_новое_продление(self):
        client = self.client(success(activity()))
        client.set_my_activity("Работает")
        client.close()
        self.tick()
        with self.assertRaisesRegex(RuntimeError, "closed"):
            client.heartbeat_my_activity()
        with self.assertRaisesRegex(RuntimeError, "closed"):
            client.set_my_activity("Снова работает")
        self.assertEqual(self.calls(), [("setMyActivity", {"text": "Работает"})])

    def test_асинхронный_клиент_делит_жизненный_цикл_с_синхронным(self):
        opener = FakeOpener(success(activity()))
        client = AsyncClient("test-token", "https://bot.example.test", discover=False, opener=opener)

        async def run():
            await client.set_my_activity("Работает")
            await client.close()

        asyncio.run(run())
        self.tick()
        self.assertEqual(len(opener.requests), 1)
