package tech.gusik.gusvoice

import android.app.NotificationManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.AtomicFile
import android.util.Base64
import android.util.JsonReader
import android.util.JsonToken
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.StringReader
import java.net.URI
import java.security.MessageDigest
import java.util.UUID

/**
 * Отдельное согласие, адрес и ключ для каждой гостевой регистрации.
 * Подготовка не включает доставку. Только подтверждённые записи переживают закрытие приложения.
 * Все обращения из моста, сервиса и получателей сериализованы на одном объекте процесса.
 */
internal object GuestPushRoutes {
  private const val LIMIT = 8
  private const val PREPARE_MS = 5 * 60_000L
  private const val MAX_MS = 90 * 24 * 60 * 60_000L
  private const val ROTATE = "{\"rotate\":true}"
  private val device = Regex("[a-f0-9]{32}")
  private val host = Regex("[a-z2-7]{32}")
  private val entity = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
  private val prefix = "GVG1".toByteArray(Charsets.US_ASCII)
  private val main by lazy { Handler(Looper.getMainLooper()) }

  // Только встроенная тема требует хранения URL. Внешний endpoint сверяется по отпечатку.
  private class Entry(
    val id: String, val instance: String, val topicUrl: String, val shared: String, val keys: JSONObject,
  )
  private class Draft(val entry: Entry, val expires: Long)
  private class Grant(val entry: Entry, val until: Long)
  private val drafts = mutableMapOf<String, Draft>()
  private var grants: Map<String, Grant>? = null
  private var expiry: Runnable? = null

  private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "guest-push-v1"))

  private fun validBase(base: String): Boolean {
    if (!StorePush.EMBEDDED_DISTRIBUTOR || base.length !in 9..512 || !base.startsWith("https://")) return false
    val uri = URI(base)
    if (uri.host.isNullOrEmpty() || uri.userInfo != null || uri.query != null || uri.fragment != null ||
      uri.port == 0 || uri.port > 65535 || base.toHttpUrlOrNull() == null) return false
    return uri.rawPath.isEmpty() || uri.rawPath.drop(1).split('/').all {
      it != "." && it != ".." && it.matches(Regex("[a-zA-Z0-9._~-]+"))
    }
  }

  private fun external(context: Context): String = StorePush.endpoint(context).ifEmpty {
    context.getSharedPreferences(UnifiedPushReceiver.PREFS, Context.MODE_PRIVATE)
      .getString(UnifiedPushReceiver.KEY_ENDPOINT, "").orEmpty()
  }

  private fun fingerprint(url: String): String = Base64.encodeToString(
    MessageDigest.getInstance("SHA-256").digest(url.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP or Base64.URL_SAFE,
  )

  // Даже после отзыва получатель мог сохранить внешний endpoint. На таком адресе принимаем
  // только подтверждённый домашним ключом шифр либо отдельный гостевой конверт.
  private fun sharedPrefs(context: Context) = context.getSharedPreferences("guest-push-addresses", Context.MODE_PRIVATE)
  fun sharedAddress(context: Context, url: String): Boolean {
    val p = sharedPrefs(context)
    return if (url.isEmpty()) p.contains("shared") else p.contains(fingerprint(url))
  }

  @Synchronized
  fun prepare(context: Context, deviceId: String, instanceId: String, rawBase: String): String {
    if (!device.matches(deviceId) || !host.matches(instanceId)) return ""
    val base = rawBase.trimEnd('/')
    val endpoint = if (rawBase.isEmpty()) {
      external(context).also {
        val url = it.toHttpUrlOrNull()
        if (url == null || !url.isHttps || url.username.isNotEmpty() || url.password.isNotEmpty() || url.fragment != null) return ""
      }
    } else {
      if (!validBase(base)) return ""
      ""
    }
    val shared = if (endpoint.isEmpty()) "" else fingerprint(endpoint)
    val existing = current(context)[deviceId]?.entry ?: drafts[deviceId]?.entry
    if (existing != null && (existing.instance != instanceId || existing.shared != shared ||
      (base.isNotEmpty() && existing.topicUrl.substringBeforeLast('/') != base))) return ROTATE
    if (existing == null && drafts.size >= LIMIT) return ""
    if (shared.isNotEmpty() && !sharedAddress(context, endpoint) &&
      !sharedPrefs(context).edit().putBoolean("shared", true).putBoolean(shared, true).commit()) return ""
    val entry = existing ?: Entry(
      deviceId, instanceId,
      if (base.isEmpty()) "" else base + "/up" + UUID.randomUUID().toString().replace("-", ""),
      shared, PushCrypto.newKeyMaterial(),
    )
    if (existing == null) {
      drafts[deviceId] = Draft(entry, SystemClock.elapsedRealtime() + PREPARE_MS)
      main.postDelayed({ synchronized(this) { expireDrafts() } }, PREPARE_MS)
    }
    return JSONObject().put("keys", PushCrypto.registration(entry.keys))
      .put("endpoint", entry.topicUrl.ifEmpty { endpoint }).toString()
  }

  private fun expireDrafts() {
    val now = SystemClock.elapsedRealtime()
    drafts.entries.removeAll { it.value.expires <= now }
  }

  private fun load(context: Context): Map<String, Grant> = try {
    val rows = JSONArray(String(file(context).readFully(), Charsets.UTF_8))
    require(rows.length() <= LIMIT)
    val saved = mutableMapOf<String, Grant>()
    for (i in 0 until rows.length()) {
      val row = rows.getJSONObject(i)
      val e = Entry(row.getString("id"), row.getString("instance"), row.getString("topic"), row.getString("shared"), row.getJSONObject("keys"))
      require(device.matches(e.id) && host.matches(e.instance) && e.topicUrl.isEmpty() != e.shared.isEmpty())
      if (e.topicUrl.isNotEmpty()) require(validBase(e.topicUrl.substringBeforeLast('/')) &&
        e.topicUrl.substringAfterLast('/').matches(Regex("up[0-9a-f]{32}")))
      saved[e.id] = Grant(e, row.getLong("until"))
    }
    saved
  } catch (_: Exception) {
    emptyMap()
  }

  private fun persist(context: Context, next: Map<String, Grant>): Boolean {
    val storage = file(context)
    if (next.isEmpty()) {
      storage.delete()
      return !storage.baseFile.exists()
    }
    val rows = JSONArray()
    for ((id, grant) in next) with(grant.entry) {
      rows.put(JSONObject().put("id", id).put("instance", instance).put("topic", topicUrl)
        .put("shared", shared).put("keys", keys).put("until", grant.until))
    }
    return try {
      val out = storage.startWrite()
      try {
        out.write(rows.toString().toByteArray(Charsets.UTF_8))
        storage.finishWrite(out)
        true
      } catch (e: Exception) {
        storage.failWrite(out)
        throw e
      }
    } catch (_: Exception) {
      // Не оставляем на диске старую версию отозванных разрешений.
      storage.delete()
      false
    }
  }

  private fun schedule(context: Context) {
    expiry?.let { main.removeCallbacks(it) }
    val next = grants?.values?.minOfOrNull { it.until } ?: return
    val app = context.applicationContext
    expiry = Runnable {
      synchronized(this) { current(app); schedule(app) }
      PushDistributorService.refresh(app)
    }.also { main.postDelayed(it, (next - System.currentTimeMillis()).coerceAtLeast(1L)) }
  }

  private fun current(context: Context): Map<String, Grant> {
    expireDrafts()
    val restored = grants == null
    val all = grants ?: load(context)
    val now = System.currentTimeMillis()
    val live = all.filterValues { it.until > now }
    if (restored || live.size != all.size) {
      grants = live
      if (all.size != live.size) {
        cancel(context, all.keys - live.keys)
        persist(context, live)
      }
      schedule(context)
    }
    return live
  }

  /** Полная замена списка. Ошибка одной заявки не продлевает и не срывает остальные. */
  @Synchronized
  fun replace(context: Context, json: String): Boolean {
    val previous = current(context)
    val input = try { if (json.length <= 8192) JSONArray(json) else null } catch (_: Exception) { null }
    val rows = input?.takeIf { it.length() <= LIMIT } ?: JSONArray()
    var ok = input === rows
    val next = mutableMapOf<String, Grant>()
    val hosts = mutableSetOf<String>()
    val now = System.currentTimeMillis()
    for (i in 0 until rows.length()) {
      val row = rows.optJSONObject(i)
      val id = row?.opt("deviceId") as? String
      val entry = previous[id]?.entry ?: drafts[id]?.entry
      val time = row?.opt("until")
      val until = (time as? Long) ?: 0L
      if (entry == null || row?.opt("instanceId") != entry.instance || until <= now || until > now + MAX_MS ||
        (entry.shared.isNotEmpty() && entry.shared != fingerprint(external(context))) ||
        !hosts.add(entry.instance)) {
        ok = false
        continue
      }
      next[entry.id] = Grant(entry, until)
    }
    if (rows.length() == 0) drafts.clear()
    val stored = persist(context, next)
    grants = if (stored) next else previous.filterKeys { it in next }
    // Удаления действуют сразу. Новую тему при отказе Android запускать службу
    // откатываем, чтобы она не подавляла пересылаемые домом уведомления.
    val started = PushDistributorService.refresh(context.applicationContext)
    if (stored && !started) {
      grants = next.filterValues { it.entry.topicUrl.isEmpty() || it.entry.id in previous }
      persist(context, grants.orEmpty())
    }
    if (stored) drafts.keys.removeAll(grants.orEmpty().keys)
    cancel(context, previous.keys - grants.orEmpty().keys)
    schedule(context)
    return started && stored && ok
  }

  private fun cancel(context: Context, ids: Set<String>) {
    if (ids.isEmpty()) return
    try {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.activeNotifications.filter { n -> ids.any { n.tag?.startsWith("guest:$it:") == true } }
        .forEach { manager.cancel(it.tag, it.id) }
    } catch (_: Exception) { /* Даже если ОС отказала, переход повторно проверит маршрут. */ }
  }

  @Synchronized
  fun embedded(context: Context): Map<String, String> = current(context).values.mapNotNull { grant ->
    grant.entry.topicUrl.takeIf { it.isNotEmpty() }?.let { grant.entry.id to it }
  }.toMap()

  @Synchronized
  fun confirmed(context: Context, deviceId: String, instanceId: String, until: Long): Boolean {
    val route = current(context)[deviceId] ?: return false
    return route.entry.instance == instanceId && route.until >= until
  }

  @Synchronized
  fun direct(context: Context, instanceId: String): Boolean = current(context).values.any {
    it.entry.instance == instanceId && (it.entry.shared.isEmpty() || it.entry.shared == fingerprint(external(context)))
  }

  @Synchronized
  fun validTap(context: Context, deviceId: String, instanceId: String, server: String, channel: String): Boolean =
    entity.matches(server) && entity.matches(channel) && current(context)[deviceId]?.entry?.instance == instanceId

  fun wrapped(message: ByteArray): Boolean = message.size >= prefix.size && prefix.indices.all { message[it] == prefix[it] }

  class Mention(val deviceId: String, val instance: String, val server: String, val channel: String, val silent: Boolean)

  /** Обрабатывается отдельно от домашнего JSON. В гостевой теме разрешён только GVG1 своей подписки. */
  @Synchronized
  fun deliver(context: Context, message: ByteArray, expected: String?, endpoint: String, show: (Mention) -> Unit) {
    if (message.size !in 139..4132 || !wrapped(message)) return
    val id = String(message, 4, 32, Charsets.US_ASCII)
    if (!device.matches(id) || (expected != null && expected != id)) return
    val grant = current(context)[id] ?: return
    val entry = grant.entry
    if (expected != null) {
      if (entry.topicUrl.isEmpty() || entry.topicUrl != endpoint) return
    } else if (endpoint.isEmpty() || entry.shared != fingerprint(endpoint)) return
    val clear = PushCrypto.decryptGuest(entry.keys, message.copyOfRange(36, message.size)) ?: return
    val mention = try { parse(clear, entry) } catch (_: Exception) { return }
    if (grant.until > System.currentTimeMillis()) show(mention)
  }

  private fun parse(clear: ByteArray, entry: Entry): Mention {
    val fields = mutableMapOf<String, String>()
    var silent = false
    JsonReader(StringReader(String(clear, Charsets.UTF_8))).use { reader ->
      reader.beginObject()
      while (reader.hasNext()) {
        val key = reader.nextName()
        if (key == "silent") {
          require(!silent && reader.peek() == JsonToken.BOOLEAN && reader.nextBoolean())
          silent = true
        } else {
          require(key in setOf("type", "deviceId", "instanceId", "serverId", "channelId") &&
            key !in fields && reader.peek() == JsonToken.STRING)
          fields[key] = reader.nextString()
        }
      }
      reader.endObject()
      require(reader.peek() == JsonToken.END_DOCUMENT)
    }
    require(fields["type"] == "mention" && fields["deviceId"] == entry.id && fields["instanceId"] == entry.instance)
    val server = fields.getValue("serverId")
    val channel = fields.getValue("channelId")
    require(entity.matches(server) && entity.matches(channel))
    return Mention(entry.id, entry.instance, server, channel, silent)
  }
}
