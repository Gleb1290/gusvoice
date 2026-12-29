package tech.gusik.gusvoice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * EMBEDDED UnifiedPush distributor. Instead of requiring a SEPARATE distributor app (the ntfy app),
 * GusVoice holds its OWN persistent WebSocket to the instance's ntfy — address learned from the
 * server's /config.json discovery (`pushGateway`) and handed in via the JS bridge. So one prebuilt
 * client wakes on DMs/@mentions with zero extra apps and no manual server entry.
 *
 * Wire-up: subscribes to `wss://<ntfyBase>/<topic>/ws`; the backend publishes wake payloads to
 * `https://<ntfyBase>/<topic>` (that URL is the endpoint the client registers with the backend). The
 * ntfy topic must be anon-readable (ntfy's default). Reconnects with capped exponential backoff.
 *
 * COST (inherent to embedding): a persistent low-priority foreground notification + a kept-alive
 * socket (battery). This is the same thing the ntfy app does — we just do it in-process so the user
 * installs nothing extra. Scope: Android only (desktop stays connected via its gateway WS while open).
 */
class PushDistributorService : Service() {
  // Владение сокетами и повторными попытками — у главной очереди. Меняем только затронутую тему.
  private val main = Handler(Looper.getMainLooper())
  private val sockets = mutableMapOf<String, Topic>()
  private var closed = false
  private val client by lazy {
    OkHttpClient.Builder()
      .pingInterval(45, TimeUnit.SECONDS)
      .retryOnConnectionFailure(true)
      .build()
  }
  private val guestClient by lazy {
    client.newBuilder().followRedirects(false).followSslRedirects(false).build()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      startForegroundNotice()
    } catch (e: Exception) {
      // Android 12+ может отказать фоновой службе. Не перезапускаем её в цикле.
      Log.w(TAG, "push foreground unavailable: " + e.javaClass.simpleName)
      stopSelf()
      return START_NOT_STICKY
    }
    running = this
    return if (sync()) START_STICKY else START_NOT_STICKY
  }

  private fun sync(): Boolean {
    if (closed) return false
    val desired = GuestPushRoutes.embedded(this).toMutableMap()
    val base = prefs().getString(KEY_NTFY_BASE, "").orEmpty()
    val topic = prefs().getString(KEY_TOPIC, "").orEmpty()
    if (base.isNotEmpty() && topic.isNotEmpty()) desired[HOME] = base.trimEnd('/') + "/" + topic
    for ((id, socket) in sockets.toMap()) {
      if (socket.url != desired[id]) {
        sockets.remove(id)
        socket.cancel()
      }
    }
    for ((id, url) in desired) {
      if (id in sockets) continue
      val socket = Topic(id, url)
      sockets[id] = socket
      socket.connect()
    }
    if (sockets.isEmpty()) {
      if (running === this) running = null
      stopSelf()
    }
    return sockets.isNotEmpty()
  }

  private inner class Topic(val id: String, val url: String) {
    @Volatile private var ws: WebSocket? = null
    private var delay = 1_000L
    private val retry = Runnable { connect() }
    private fun active(): Boolean = !closed && sockets[id] === this

    fun connect() {
      if (!active() || ws != null) return
      if (id != HOME && GuestPushRoutes.embedded(this@PushDistributorService)[id] != url) {
        sync()
        return
      }
      val request = try {
        Request.Builder().url(url.replaceFirst("http", "ws") + "/ws").build()
      } catch (_: IllegalArgumentException) {
        return
      }
      ws = (if (id == HOME) client else guestClient).newWebSocket(request, object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
          // Быстрое чередование открытий и обрывов не должно сбрасывать задержку гостя.
          main.postDelayed({ if (active() && ws === webSocket) delay = 1_000L }, if (id == HOME) 0L else 30_000L)
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
          if (id != HOME && text.length > 8192) return
          // Расшифровка и построение уведомления остаются в рабочем потоке OkHttp.
          if (ws === webSocket) receive(text)
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = retryLater(webSocket)

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
          webSocket.close(1000, null)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = retryLater(webSocket)
      })
    }

    private fun receive(text: String) {
      val env = try { JSONObject(text) } catch (_: Exception) { return }
      if (env.optString("event") != "message") return
      val encoded = env.optString("encoding") == "base64"
      if (id != HOME && (!encoded || env.optString("topic") != url.substringAfterLast('/'))) return
      val body = env.optString("message")
      if (body.isEmpty()) return
      val bytes = if (encoded) {
        try {
          android.util.Base64.decode(body, android.util.Base64.DEFAULT)
        } catch (_: IllegalArgumentException) { return }
      } else body.toByteArray(Charsets.UTF_8)
      if (id == HOME) {
        PushNotifier.show(this@PushDistributorService, bytes, url, embeddedHome = true)
      } else {
        PushNotifier.showGuest(this@PushDistributorService, bytes, id, url)
      }
    }

    private fun retryLater(webSocket: WebSocket) {
      main.post {
        if (active() && ws === webSocket) {
          ws = null
          main.postDelayed(retry, delay)
          delay = (delay * 2).coerceAtMost(60_000L)
        }
      }
    }

    fun cancel() {
      main.removeCallbacks(retry)
      val previous = ws
      ws = null
      previous?.cancel()
    }
  }

  private fun startForegroundNotice() {
    ensureChannel()
    val open = PendingIntent.getActivity(
      this,
      0,
      Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val n: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("GusVoice")
      .setContentText("Уведомления включены")
      .setSmallIcon(R.drawable.ic_stat_mic)
      .setContentIntent(open)
      .setOngoing(true)
      .setSilent(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .build()
    // API 29+ requires the FGS type at start; it must match the manifest's foregroundServiceType.
    // 🔴 #212: Android 14+ — `specialUse`. У `dataSync` с Android 15 лимит 6 ч в сутки (дальше
    // `onTimeout`, а не остановились — процесс падает) и запрет старта из BOOT_COMPLETED: после
    // перезагрузки пушей не было до первого открытия приложения.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      startForeground(NOTIF_ID, n)
    }
  }

  /**
   * Система исчерпала лимит времени службы (Android 15+, типы с лимитом). С `specialUse` не должно
   * случаться, но если тип когда-нибудь вернётся к `dataSync`, без остановки здесь процесс падает с
   * `RemoteServiceException`. Остановиться тихо: пуш вернётся при следующем открытии приложения.
   */
  override fun onTimeout(startId: Int, fgsType: Int) {
    Log.w(TAG, "foreground service timeout (type=$fgsType) — stopping")
    stopSelf()
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (mgr.getNotificationChannel(CHANNEL_ID) == null) {
      mgr.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Фоновые уведомления", NotificationManager.IMPORTANCE_MIN).apply {
          description = "Держит связь для доставки уведомлений, когда приложение закрыто"
          setShowBadge(false)
        },
      )
    }
  }

  override fun onDestroy() {
    closed = true
    if (running === this) running = null
    main.removeCallbacksAndMessages(null)
    sockets.values.forEach { it.cancel() }
    sockets.clear()
    super.onDestroy()
  }

  private fun prefs() = getSharedPreferences(UnifiedPushReceiver.PREFS, Context.MODE_PRIVATE)

  companion object {
    @Volatile private var running: PushDistributorService? = null
    private const val HOME = ""
    private const val CHANNEL_ID = "gusvoice_push_bg"
    private const val NOTIF_ID = 4211
    private const val TAG = "GusVoicePush"
    const val KEY_NTFY_BASE = "emb_ntfy_base"
    const val KEY_TOPIC = "emb_topic"

    fun refresh(ctx: Context): Boolean {
      if (!StorePush.EMBEDDED_DISTRIBUTOR) return true
      val service = running
      if (service != null) {
        // Запущенную службу не стартуем повторно при переподтверждении подписки в фоне.
        // Android может запретить такой запуск. Действующий домашний сокет остаётся на месте.
        val app = ctx.applicationContext
        return service.main.post {
          if (running === service) service.sync() else refresh(app)
        }
      }
      return try {
        val i = Intent(ctx, PushDistributorService::class.java)
        val prefs = ctx.getSharedPreferences(UnifiedPushReceiver.PREFS, Context.MODE_PRIVATE)
        val home = !prefs.getString(KEY_NTFY_BASE, "").isNullOrEmpty() &&
          !prefs.getString(KEY_TOPIC, "").isNullOrEmpty()
        if (!home && GuestPushRoutes.embedded(ctx).isEmpty()) ctx.stopService(i)
        else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i)
        else ctx.startService(i)
        true
      } catch (_: Exception) {
        false
      }
    }
  }
}
