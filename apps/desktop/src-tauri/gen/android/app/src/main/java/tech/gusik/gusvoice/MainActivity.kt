package tech.gusik.gusvoice

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.ActionMode
import android.view.KeyEvent
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.activity.BackEventCompat
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.graphics.Insets
import androidx.core.location.LocationManagerCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.lang.ref.WeakReference

/** Install-once flag for the renderer-gone guard: onCreate re-runs on activity recreation, but the
 *  uncaught-exception handler is process-wide — re-wrapping it would stack delegation layers. */
private var rendererGoneGuardInstalled = false

class MainActivity : TauriActivity() {
  // Registered at construction (before the activity is STARTED) — the required ActivityResult pattern.
  private val requestPerms =
    registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { }

  // Медиа для клиента (05.10, вложения «как в Telegram»): своя галерея, «Файлы», «Сохранить» / «Копировать изображение» —
  // MediaBridge.kt. Окна системы — через эти два контракта: регистрировать их можно только при создании активности.
  private val media = MediaBridge(this)
  private val requestMediaPerms =
    registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { media.onPermissionResult() }
  private val pickDocuments =
    registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { media.onDocumentsPicked(it) }

  // Системная камера листа (10.10, #218): CAMERA объявлено в манифесте (камера звонков), а при объявленном и не выданном
  // разрешении ACTION_IMAGE_CAPTURE / ACTION_VIDEO_CAPTURE падают с SecurityException — сначала окно разрешения, потом камера.
  private val requestCamera =
    registerForActivityResult(ActivityResultContracts.RequestPermission()) { media.onCameraPermission(it) }
  private val capture =
    registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { media.onCaptureResult(it.resultCode, it.data) }

  // Вывод звука звонка 1:1 — кнопка «Динамик» (13.10, #218; CallAudio.kt). Изменение вывода → клиент перечитывает `callAudioState`.
  private var btAsked = false
  // Лениво: в конструкторе Activity контекст ещё не привязан (`applicationContext` — NPE); тип явно — лямбда ссылается на само поле.
  private val callAudioLazy: Lazy<CallAudio> = lazy {
    CallAudio(this) {
      webViewRef?.evaluateJavascript("window.__gvCallAudioChanged && window.__gvCallAudioChanged()", null)
      // Android 12+: к гарнитуре без «Устройств поблизости» нет имени (и часть телефонов не даёт переключиться) — спросить один раз.
      if (!btAsked && callAudio.needsBluetoothPermission()) {
        btAsked = true
        requestPerms.launch(arrayOf(Manifest.permission.BLUETOOTH_CONNECT))
      }
    }
  }
  private val callAudio: CallAudio by callAudioLazy

  // Only the optional channel-volume bridge opts into stream selection; old JS leaves it untouched.
  private val voiceChannelVolume = VoiceChannelVolume(this)

  // «Поднести к уху» (14.10, G67; RaiseToEar.kt): датчик приближения, пока в ленте играет голосовое. Во время звонка 1:1 звук не трогает.
  private val raiseToEarLazy: Lazy<RaiseToEar> = lazy { RaiseToEar(this) { callAudioLazy.isInitialized() && callAudio.isActive() } }
  private val raiseToEar: RaiseToEar by raiseToEarLazy

  fun launchMediaPermissions(perms: Array<String>) = requestMediaPerms.launch(perms)

  fun launchCameraPermission() = requestCamera.launch(Manifest.permission.CAMERA)

  fun launchCapture(intent: Intent) = capture.launch(intent)

  // Системное приложение «Файлы» (DocumentsUI): ACTION_OPEN_DOCUMENT с несколькими, любой тип.
  fun launchDocumentPicker() = pickDocuments.launch(arrayOf("*/*"))

  // The WebView we hand the back gesture to. Captured in onWebViewCreate; null until the shell builds it.
  private var webViewRef: WebView? = null

  // Приоритет рендерера до входа в голос (#209, механизм 2): (priority, waivedWhenNotVisible); null — голос не держит приоритет.
  private var rendererPriorityBeforeVoice: Pair<Int, Boolean>? = null

  /**
   * Фоновый голос на Xiaomi/HyperOS (#209, механизм 2; клиент — `voiceKeepAlive.ts`). Свернули приложение — wry
   * (`WryActivity.onPause`) зовёт `WebView.onPause()`, страница скрыта, и при политике «снять важность, когда не видно»
   * рендерер уходит в фон: в живом разборе он получал ~20 мс процессора за 2 с, `SyncReader::Read timed out`, и Chromium
   * останавливал все выводы звука. На время голоса держим RENDERER_PRIORITY_IMPORTANT без снятия в фоне; на выходе
   * возвращаем то, что стояло. Главный поток. API 26+, ниже — ничего.
   */
  private fun applyVoiceRendererPriority(on: Boolean) {
    val wv = webViewRef ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      try {
        if (on) {
          if (rendererPriorityBeforeVoice == null) {
            rendererPriorityBeforeVoice = Pair(wv.rendererRequestedPriority, wv.rendererPriorityWaivedWhenNotVisible)
          }
          wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
          android.util.Log.i("GusVoice", "voice renderer priority: important, not waived (before: $rendererPriorityBeforeVoice)")
        } else {
          val before = rendererPriorityBeforeVoice ?: return
          rendererPriorityBeforeVoice = null
          wv.setRendererPriorityPolicy(before.first, before.second)
          android.util.Log.i("GusVoice", "voice renderer priority: restored $before")
        }
      } catch (e: Exception) {
        android.util.Log.w("GusVoice", "voice renderer priority failed", e)
      }
    }
  }

  // Системная строка над выделенным текстом («Вставить / Копировать…») — пока она открыта, «назад» закрывает её.
  private var textActionMode: ActionMode? = null

  private var backCallback: OnBackPressedCallback? = null

  // 🔴 Ход жеста AndroidX отдаёт только ВЕРХНЕМУ обработчику, а `AppPlugin` Tauri вешает свой позже нашего (при загрузке
  // плагинов вместе с WebView): начало и ход уходили ему и пропадали (эмулятор, Android 15), отпускание доходило до нас
  // кружным путём через его `activity.onBackPressed()`. На 14+ поднимаем свой наверх; WebView истории не ведёт (одна
  // страница), так что ветка `goBack` плагина и раньше не срабатывала.
  private fun raiseBackCallback() {
    if (Build.VERSION.SDK_INT < 34) return
    val cb = backCallback ?: return
    cb.remove()
    onBackPressedDispatcher.addCallback(this, cb)
  }

  // Жест «назад» в клиент: фаза, прогресс 0..1, край (0 — левый, 1 — правый), высота пальца в CSS-px.
  private fun sendBackGesture(phase: String, e: BackEventCompat) {
    val wv = webViewRef ?: return
    val y = e.touchY / resources.displayMetrics.density
    wv.evaluateJavascript("window.__gvBackGesture && window.__gvBackGesture('$phase', ${e.progress}, ${e.swipeEdge}, $y)", null)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    installRendererGoneGuard()
    enableEdgeToEdge()
    // Phones are portrait-only (owner, 10.10): rotating re-laid the WebView mid-screen and everything drifted.
    // Tablets/TV (smallest width >= 600dp) keep rotating; Android 16 ignores the lock on large screens anyway.
    if (resources.configuration.smallestScreenWidthDp < 600) {
      requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }
    super.onCreate(savedInstanceState)
    fitAboveKeyboard()

    // 🔴 Back gesture (#157). Without this the system back left the app from ANY screen — inside a
    // channel, inside settings, anywhere — because nothing claimed it. On Android that gesture is how
    // people go back, so the app felt foreign.
    //
    // The DECISION belongs to the web client: only it knows which sheet/panel/pane is open. We just
    // hand the gesture over; if the client has nothing to close it calls exitApp() itself. That also
    // sidesteps evaluateJavascript being async — we never need its answer.
    val back = object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        // 🔴 Открыта системная строка над полем («Вставить») — закрываем только её (#212, 29.09, S25): иначе
        // жест уходил клиенту, и тот уводил из беседы в список, а строка закрывалась заодно. У Telegram так же.
        textActionMode?.let {
          it.finish()
          return
        }
        val wv = webViewRef
        if (wv == null) {
          moveTaskToBack(true)
          return
        }
        wv.evaluateJavascript("window.__gvBack && window.__gvBack()", null)
      }

      // Предиктивная «назад» Android 14+ (G16): AndroidX сам вешает OnBackAnimationCallback (манифест —
      // enableOnBackInvokedCallback у MainActivity) и шлёт сюда начало, ход и отмену жеста. Отдаём их клиенту
      // (`window.__gvBackGesture` в androidBack.ts): решать, вести ли экран за пальцем, снова ему. Отпустил —
      // handleOnBackPressed выше, тот же путь, что у кнопки. Старые Android сюда не заходят.
      // Как у Telegram Android: LaunchActivity (OnBackAnimationCallback) -> ActionBarLayout.onBackStarted/onBackProgress.
      override fun handleOnBackStarted(backEvent: BackEventCompat) {
        if (Build.VERSION.SDK_INT < 34 || textActionMode != null) return
        sendBackGesture("start", backEvent)
      }

      override fun handleOnBackProgressed(backEvent: BackEventCompat) {
        if (Build.VERSION.SDK_INT < 34 || textActionMode != null) return
        sendBackGesture("progress", backEvent)
      }

      override fun handleOnBackCancelled() {
        if (Build.VERSION.SDK_INT < 34) return
        webViewRef?.evaluateJavascript("window.__gvBackGesture && window.__gvBackGesture('cancel', 0, 0, 0)", null)
      }
    }
    backCallback = back
    onBackPressedDispatcher.addCallback(this, back)

    // NB: do NOT force AudioManager.MODE_IN_COMMUNICATION here. On Samsung it routes the mic through
    // the VoIP capture path with aggressive HARDWARE ECNS (echo-cancel + noise-suppress), which mutes
    // sustained speech ("spike then silence") and adds latency. Chromium/WebRTC manages the audio mode
    // itself for getUserMedia calls and does its own software AEC — let it. (Confirmed via logcat:
    // VOIP_RECORD / voip_tx / SetECNSForVoipEnter engaged only while the mode was set.)

    // Layer 1 of Android WebView's two-layer media permission model: the OS-level grant.
    val perms = mutableListOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA)
    // POST_NOTIFICATIONS (API 33+) so the voice foreground-service notification shows immediately (#89).
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) perms.add(Manifest.permission.POST_NOTIFICATIONS)
    requestPerms.launch(perms.toTypedArray())

    // Push deep-link (#118): a notification tap launches (cold start) or resumes (singleTask →
    // onNewIntent) us with gv_dm / gv_channel extras. Stash them; the web client polls
    // consumePendingDeepLink() on boot/foreground and navigates. Prefs (not memory) so a cold start
    // that reads the intent before the WebView bridge exists doesn't lose the target.
    stashDeepLink(intent)
    // «Поделиться в GusVoice» (09.10, G79; Telegram `LaunchActivity.handleIntent`): файлы и текст из чужого приложения —
    // копия в кеш (`MediaBridge.onShareIntent`), выбор беседы — клиент. Пересоздание активности (savedInstanceState) несёт
    // ТО ЖЕ намерение — второй раз его не предлагаем.
    if (savedInstanceState == null) media.onShareIntent(intent)
  }

  /**
   * Background-crash guard. wry's generated RustWebViewClient does NOT override onRenderProcessGone,
   * and the generated/ folder is gitignored + regenerated by the tauri CLI, so it can't be patched
   * there. Android's default for an unhandled dead WebView renderer = throw "Render process ... gone/
   * crash wasn't handled ..." on the main thread → the system "GusVoice произошел сбой" dialog. MIUI
   * and friends routinely reap the renderer of a BACKGROUNDED app to reclaim memory → users saw the
   * dialog repeatedly without ever touching the app. The renderer is the entire Tauri UI and Kotlin
   * can't rebuild it (wry owns the WebView), so recovery = exit the process quietly: no dialog, the
   * sticky push service is restarted by the system, and the next launch is a fresh process. Every
   * OTHER crash is delegated to the previous (default) handler unchanged — real bugs still produce
   * the dialog + dropbox/logcat records exactly as before.
   */
  private fun installRendererGoneGuard() {
    if (rendererGoneGuardInstalled) return
    rendererGoneGuardInstalled = true
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, e ->
      if (isRendererGone(e)) {
        android.util.Log.e("GusVoice", "WebView renderer gone — exiting quietly (no crash dialog)", e)
        android.os.Process.killProcess(android.os.Process.myPid())
      } else {
        previous?.uncaughtException(thread, e)
          ?: android.os.Process.killProcess(android.os.Process.myPid())
      }
    }
  }

  /** True when the crash is the framework's unhandled-renderer-death RuntimeException (all known
   *  message variants contain "Render process"); checks the cause chain, bounded for safety. */
  private fun isRendererGone(e: Throwable): Boolean {
    var cur: Throwable? = e
    var depth = 0
    while (cur != null && depth < 8) {
      if (cur.message?.contains("Render process", ignoreCase = true) == true) return true
      cur = cur.cause
      depth++
    }
    return false
  }

  // singleTask: when we're already running, the tap arrives here instead of a fresh onCreate. setIntent
  // so getIntent() reflects it, then stash the deep-link for the client to consume.
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    stashDeepLink(intent)
    media.onShareIntent(intent)
  }

  /** Encode a deep-link into prefs: "dm:<id>", "ch:<serverId>:<channelId>" or "invite:<url>". */
  private fun stashDeepLink(intent: Intent?) {
    /*
     * Ссылка-приглашение (#139, F4, §4.2.2): `gusvoice://join?invite=https://host/i/CODE`.
     * Кладём её в ТЕ ЖЕ prefs, что и переход по пушу: путь до клиента уже есть и проверен, а два
     * механизма «отложенного намерения» однажды разошлись бы в поведении.
     * ⚠️ Разбор адреса — на стороне клиента (`deepLinkInvite.ts`): здесь только передаём строку.
     * Решать, что считать годной ссылкой, должно одно место, а не Kotlin и TypeScript по-разному.
     */
    val data = intent?.data
    if (data != null && data.scheme.equals("gusvoice", ignoreCase = true)) {
      getSharedPreferences(UnifiedPushReceiver.PREFS, MODE_PRIVATE)
        .edit().putString(UnifiedPushReceiver.KEY_DEEPLINK, "invite:" + data.toString()).apply()
      return
    }
    val dmId = intent?.getStringExtra(UnifiedPushReceiver.EXTRA_DM).orEmpty()
    val channelId = intent?.getStringExtra(UnifiedPushReceiver.EXTRA_CHANNEL).orEmpty()
    val serverId = intent?.getStringExtra(UnifiedPushReceiver.EXTRA_SERVER).orEmpty()
    val instanceId = intent?.getStringExtra(UnifiedPushReceiver.EXTRA_INSTANCE).orEmpty()
    // Уведомление могло остаться в шторке после выхода. Проверяем разрешение и при тапе,
    // и при выдаче ссылки WebView, чтобы отложенный переход не достался новой учётке.
    if (intent?.hasExtra(UnifiedPushReceiver.EXTRA_GUEST_DEVICE) == true) {
      val device = intent.getStringExtra(UnifiedPushReceiver.EXTRA_GUEST_DEVICE).orEmpty()
      if (dmId.isEmpty() && !intent.hasExtra(CallNotifier.EXTRA_ANSWER) &&
        GuestPushRoutes.validTap(this, device, instanceId, serverId, channelId)) {
        getSharedPreferences(UnifiedPushReceiver.PREFS, MODE_PRIVATE).edit()
          .putString(UnifiedPushReceiver.KEY_DEEPLINK, "guest:$device:$instanceId:$serverId:$channelId").apply()
      }
      return
    }
    // Тап по уведомлению беседы (Р1, G17): уведомление снято (`autoCancel`) — забыть и его историю, иначе следующий пуш
    // покажет уже увиденные сообщения.
    if (dmId.isNotEmpty()) ConversationNotifier.clear(this, dmId)
    // «Ответить» входящего звонка (G73): снять уведомление звонка; клиент примет звонок по ссылке `call:<callId>:<dmId>`.
    val answer = intent?.getStringExtra(CallNotifier.EXTRA_ANSWER).orEmpty()
    if (answer.isNotEmpty()) CallNotifier.dismiss(this, answer)
    /*
     * Отдельный вид ссылки, а не лишнее поле в существующей (#139, F5): у старых сборок клиента
     * "fed:…" просто не совпадёт ни с одним разбором и будет пропущен, тогда как четвёртая часть в
     * "ch:…" увела бы их в несуществующий канал. Правило то же, что во всём протоколе: добавлять
     * так, чтобы сторона постарше молча не поняла, а не поняла неправильно.
     */
    val link = when {
      answer.isNotEmpty() && dmId.isNotEmpty() -> "call:$answer:$dmId"
      dmId.isNotEmpty() -> "dm:$dmId"
      channelId.isNotEmpty() && instanceId.isNotEmpty() -> "fed:$instanceId:$serverId:$channelId"
      channelId.isNotEmpty() -> "ch:$serverId:$channelId"
      else -> return
    }
    getSharedPreferences(UnifiedPushReceiver.PREFS, MODE_PRIVATE)
      .edit().putString(UnifiedPushReceiver.KEY_DEEPLINK, link).apply()
  }

  override fun onActionModeStarted(mode: ActionMode) {
    super.onActionModeStarted(mode)
    textActionMode = mode
  }

  override fun onActionModeFinished(mode: ActionMode) {
    super.onActionModeFinished(mode)
    if (textActionMode === mode) textActionMode = null
  }

  /**
   * 🔴 Страница сжимается под клавиатуру, а не уезжает вверх (#212, 29.09, проход по касаниям на S25).
   *
   * С `enableEdgeToEdge()` окно под клавиатуру не ужимается само (Android 15 игнорирует `adjustResize` для
   * приложений на весь экран), и WebView поступал по-браузерному: сдвигал видимую часть страницы. Замер: из 891 px
   * видно 559, сдвиг 332 — шапка беседы и верх ленты уходили за экран, в короткой беседе над полем было пусто,
   * а панель вкладок прежде вставала прямо над клавиатурой. У Telegram лента сжимается, шапка остаётся.
   *
   * Поэтому высоту клавиатуры отдаём ОТСТУПОМ снизу у корня содержимого: WebView становится короче ровно на неё, и
   * вёрстка раскладывается заново (`innerHeight` меньше). Детям вставку клавиатуры не передаём — иначе WebView
   * вдобавок сдвинул бы страницу ещё раз. Пока клавиатура открыта, прячем и нижний отступ системной панели: она
   * под клавиатурой, и `env(safe-area-inset-bottom)` дал бы пустую полосу между полем и клавишами.
   */
  private fun fitAboveKeyboard() {
    val content = findViewById<View>(android.R.id.content) ?: return
    ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      v.setPadding(v.paddingLeft, v.paddingTop, v.paddingRight, ime.bottom)
      val out = if (ime.bottom == 0) insets else {
        val b = WindowInsetsCompat.Builder(insets).setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
        for (type in intArrayOf(
          WindowInsetsCompat.Type.navigationBars(),
          WindowInsetsCompat.Type.systemBars(),
          WindowInsetsCompat.Type.tappableElement(),
          WindowInsetsCompat.Type.mandatorySystemGestures(),
        )) {
          val i = insets.getInsets(type)
          b.setInsets(type, Insets.of(i.left, i.top, i.right, 0))
        }
        b.build()
      }
      publishSafeArea(out)
      out
    }
  }

  /**
   * 🔴 Системные панели — в страницу сами (08.10, S20+ с WebView 111 и тремя кнопками: панель вкладок уезжала под
   * «назад / домой / недавние»). WebView до ~M135 при edge-to-edge кладёт в `env(safe-area-inset-*)` только вырез
   * экрана, а строку состояния и панель навигации — нет (замер на эмуляторе: WebView 124 — низ 0, WebView 145 — 48 px).
   * Поэтому те же вставки (системные панели ∪ вырез, при открытой клавиатуре низ уже обнулён выше) отдаём странице
   * CSS-переменными `--gv-sat/-sar/-sab/-sal` в CSS-пикселях; CSS берёт `max(env(…), var(--gv-sa…))` — на новом
   * WebView оба числа равны, двойного отступа нет. Пока страницы нет — значение ждёт в [safeAreaJson], клиент забирает
   * его на старте мостом `GusVoiceNative.safeArea()` (и после перезагрузки страницы тоже).
   */
  @Volatile private var safeAreaJson = ""

  private fun publishSafeArea(insets: WindowInsetsCompat) {
    val i = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
    val d = resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
    fun css(px: Int) = String.format(java.util.Locale.US, "%.2f", px / d)
    val json = "{\"top\":${css(i.top)},\"right\":${css(i.right)},\"bottom\":${css(i.bottom)},\"left\":${css(i.left)}}"
    if (json == safeAreaJson) return
    safeAreaJson = json
    webViewRef?.evaluateJavascript("window.__gvSafeArea && window.__gvSafeArea($json)", null)
  }

  // Layer 2: grant the media-capture resources the page requests; the OS grant above is the real gate.
  // ⚠️ 05.10: wry 0.55.1 ставит СВОЙ RustWebChromeClient сразу ПОСЛЕ этого хука (main_pipe.rs: setWebView →
  // onWebViewCreate → … → setWebChromeClient), поэтому клиент ниже заменяется и в работе не участвует: разрешения и окно
  // выбора файлов (onShowFileChooser, несколько файлов — через ClipData) обслуживает клиент wry. Оставлен на случай
  // другого порядка в будущих wry. «Выбрал файлы — ничего не добавилось» (05.10) — ошибка не здесь, а в клиенте
  // (MessagePane.addFiles читал уже очищенный FileList).
  override fun onWebViewCreate(webView: WebView) {
    webViewRef = webView
    webView.post { raiseBackCallback() }
    liveWebView = WeakReference(webView) // для кнопок уведомления голоса (#156, companion ниже)
    webView.webChromeClient = object : WebChromeClient() {
      override fun onPermissionRequest(request: PermissionRequest) {
        runOnUiThread {
          val media = request.resources.filter {
            it == PermissionRequest.RESOURCE_AUDIO_CAPTURE || it == PermissionRequest.RESOURCE_VIDEO_CAPTURE
          }.toTypedArray()
          if (media.isNotEmpty()) request.grant(media) else request.deny()
        }
      }
    }

    // JS→native bridge (#89): the web client calls window.GusVoiceNative.{start,stop}VoiceService() on
    // voice join/leave to run a microphone foreground service, so locking the screen / backgrounding the
    // app doesn't let Android suspend mic capture and drop the call. Safe: this WebView only ever loads
    // our own bundled dist (no untrusted/remote page can reach this interface). Added here — before the
    // initial page load — so window.GusVoiceNative exists by the time the client runs.
    webView.addJavascriptInterface(NativeBridge(), "GusVoiceNative")

    // Объект `GusVoiceMedia` для галереи, «Файлов» и меню фото — байты сообщениями ArrayBuffer (MediaBridge.kt). Тоже до
    // первой загрузки: объект вставляется в документы, которые начнут грузиться после этого вызова.
    media.attach(webView)

    // Картинки и GIF из клавиатуры (G50): переопределение `onCreateInputConnection` в сгенерированном `RustWebView` (wry, см.
    // `src-tauri/.cargo/config.toml`) зовёт `KeyboardContent.wrap`; присланное оно отдаёт мосту медиа.
    KeyboardContent.bind(media)
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (voiceChannelVolume.dispatchKeyEvent(event)) return true
    return super.dispatchKeyEvent(event)
  }

  override fun onResume() {
    super.onResume()
    voiceChannelVolume.setForeground(true)
    // Пузырь микрофона (#156, `MicBubble.kt`): GusVoice на экране — пузырь не нужен.
    VoiceForegroundService.setAppForeground(true)
    // Android 14+: один раз предложить «Полноэкранные уведомления» (входящий звонок поверх блокировки).
    // Не посреди «Ответить» на звонок (приложение открыто принять его) — тогда не лезем с вопросом.
    if (intent?.hasExtra(CallNotifier.EXTRA_ANSWER) != true) FullScreenAsk.maybeAsk(this)
  }

  override fun onPause() {
    voiceChannelVolume.setForeground(false)
    VoiceForegroundService.setAppForeground(false)
    super.onPause()
  }

  override fun onDestroy() {
    voiceChannelVolume.release()
    if (callAudioLazy.isInitialized()) callAudio.stop()
    if (raiseToEarLazy.isInitialized()) raiseToEar.shutdown()
    media.shutdown()
    if (liveWebView?.get() === webViewRef) liveWebView = null
    super.onDestroy()
  }

  /** Ссылка для ACTION_VIEW из моста (`openExternalUri`): геопозиция или абсолютный веб-адрес. */
  private fun safeViewUri(raw: String): Uri? {
    if (raw.length > 8192) return null
    val u = try { Uri.parse(raw) } catch (_: Exception) { return null }
    val scheme = u.scheme?.lowercase() ?: return null
    return u.takeIf { scheme == "geo" || ((scheme == "https" || scheme == "http") && !u.host.isNullOrBlank()) }
  }

  inner class NativeBridge {
    // @JavascriptInterface methods run on the WebView's JS-bridge thread; starting/stopping a service
    // is thread-safe. Fire-and-forget — the web side treats these as best-effort no-ops off Android.
    @JavascriptInterface
    fun startVoiceService() {
      VoiceForegroundService.start(this@MainActivity)
    }

    @JavascriptInterface
    fun stopVoiceService() {
      VoiceForegroundService.stop(this@MainActivity)
    }

    // Приоритет рендерера на время голоса (#209, `applyVoiceRendererPriority`; клиент — `voiceKeepAlive.ts`): true — вход, false — выход.
    @JavascriptInterface
    fun voiceRendererPriority(on: Boolean) {
      runOnUiThread { applyVoiceRendererPriority(on) }
    }

    // VoiceConnection lifetime: channel start=true, cleanup=false; separate from a private call.
    @JavascriptInterface
    fun voiceChannelVolumeSet(active: Boolean) {
      runOnUiThread { voiceChannelVolume.setChannelActive(active) }
    }

    // Состояние микрофона для уведомления голоса (#156, клиент — `nativeMicActions.ts`): JSON
    // {inVoice, muted, deafened, ptt, speaking, channelName}; `{inVoice:false}` — вышли из голоса.
    @JavascriptInterface
    fun micState(json: String) {
      VoiceForegroundService.updateMicState(this@MainActivity, json)
    }

    // Пузырь микрофона поверх других приложений (#156, порция 2, `MicBubble.kt`; клиент — тумблер «Кнопка поверх
    // приложений», `nativeMicActions.ts`). Включение хранится в prefs пузыря; разрешение «Показ поверх других приложений»
    // спрашивает страница своим окном, потом `openOverlaySettings`, а по возврату перепроверяет `canDrawOverlays`.
    @JavascriptInterface
    fun micBubbleSet(enabled: Boolean) {
      VoiceForegroundService.setBubbleEnabled(this@MainActivity, enabled)
    }

    @JavascriptInterface
    fun canDrawOverlays(): Boolean = MicBubble.canDraw(this@MainActivity)

    @JavascriptInterface
    fun openOverlaySettings(): Boolean {
      runOnUiThread {
        val pkg = Uri.parse("package:$packageName")
        try {
          startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg))
        } catch (_: ActivityNotFoundException) {
          // Нет экрана «Показ поверх других приложений» (редкая прошивка) — хотя бы настройки приложения.
          try {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg))
          } catch (_: ActivityNotFoundException) {
          }
        }
      }
      return true
    }

    // «Транслировать геопозицию» в ЛС (14.10, `geolive1`, `LiveLocationService.kt`, клиент — `geoLiveSharing.ts`). start: JSON
    // {apiUrl, token, conversationId, messageId, until, backgroundMs} → true, если служба переднего плана взяла трансляцию
    // (токен — только в памяти службы); false — не взято (нет разрешения на геопозицию и т. п.), ведёт страница. stop — снять
    // одну (серверу стоп шлёт страница), stopAll — выход из аккаунта, ids — JSON-массив id сообщений, которые служба ведёт.
    @JavascriptInterface
    fun startLiveLocation(json: String): Boolean = LiveLocationService.start(this@MainActivity, json)

    @JavascriptInterface
    fun stopLiveLocation(messageId: String) {
      LiveLocationService.stop(messageId)
    }

    @JavascriptInterface
    fun stopAllLiveLocations() {
      LiveLocationService.stopAll()
    }

    @JavascriptInterface
    fun liveLocationIds(): String = LiveLocationService.idsJson()

    // Вывод звука звонка (кнопка «Динамик», `CallAudio.kt`, клиент — `nativeCallAudio.ts`). Нет этих методов (старый APK) —
    // клиент кнопку не рисует. start/stop — на входе и выходе из разговора; select — `earpiece|speaker|wired|bluetooth`;
    // state — JSON `{"active","route","devices":[{"kind","name"?}]}` ("" — не вышло). Изменения клиенту — `__gvCallAudioChanged`.
    @JavascriptInterface
    fun callAudioStart(video: Boolean) {
      callAudio.start(video)
      runOnUiThread { voiceChannelVolume.setPrivateCallActive(true) }
    }

    @JavascriptInterface
    fun callAudioStop() {
      callAudio.stop()
      runOnUiThread { voiceChannelVolume.setPrivateCallActive(false) }
    }

    @JavascriptInterface
    fun callAudioSelect(kind: String) {
      callAudio.select(kind)
    }

    @JavascriptInterface
    fun callAudioState(): String = callAudio.state()

    // Разговорный режим звука на время звонка (`CallAudio.commMode`, по умолчанию выключен): вызывать ДО `callAudioStart`.
    @JavascriptInterface
    fun callAudioSetCommMode(on: Boolean) {
      callAudio.commMode = on
    }

    // «Поднести к уху» (G67, `RaiseToEar.kt`, клиент — `nativeRaiseToEar.ts`): supported — есть датчик приближения;
    // set(true) — слушать датчик (играет голосовое и настройка включена), set(false) — перестать и вернуть звук на громкий.
    @JavascriptInterface
    fun raiseToEarSupported(): Boolean = raiseToEar.supported()

    @JavascriptInterface
    fun raiseToEarSet(on: Boolean) {
      raiseToEar.enable(on)
    }

    // Системные вставки в CSS-пикселях (`publishSafeArea`): JSON {top,right,bottom,left} или "" до первого прохода.
    @JavascriptInterface
    fun safeArea(): String = safeAreaJson

    // «Поделиться в GusVoice» со старым WebView (D22, без объекта `GusVoiceMedia`): пришедший текст — JSON или "" (`MediaBridge.legacyShare`).
    @JavascriptInterface
    fun sharedText(): String = media.legacySharedJson()

    @JavascriptInterface
    fun sharedTextDrop(token: String) {
      media.legacySharedDrop(token)
    }

    // Файл из ленты со старым WebView (без `GusVoiceMedia`, 09.10): JSON {url, name, mime, then: save|open} → системный
    // DownloadManager в «Загрузки/GusVoice»; только ссылки «Скачать» своих инстансов (`LegacyDownloads`). Ответ — код.
    @JavascriptInterface
    fun downloadFile(json: String): String = LegacyDownloads.start(this@MainActivity, json)

    // Back gesture (#157): the client calls this when it has nothing left to close. Задача уходит В
    // ФОН, а не закрывается: голос переживает сворачивание (микрофонная служба переднего плана), и
    // человек, нажавший «назад» на списке каналов, не должен вылетать из разговора.
    @JavascriptInterface
    fun exitApp() {
      runOnUiThread { moveTaskToBack(true) }
    }

    // Одноразовые фото и видео ЛС (#226, 19.10; Telegram Android `PhotoViewer` ставит FLAG_SECURE на просмотр медиа с
    // таймером): пока клиент показывает такое, окно не попадает в снимки экрана, запись и превью «Недавних». Клиент
    // снимает флаг при закрытии просмотра (`screenGuard.ts`).
    @JavascriptInterface
    fun setSecure(on: Boolean) {
      runOnUiThread {
        if (on) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        else window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
      }
    }

    // Поворот экрана в просмотре фото/видео (19.10, просьба владельца): телефон закреплён в портрете (`onCreate`), а на время
    // полноэкранного просмотра клиент снимает закреп (`viewerRotation.ts`) — экран следует датчику с учётом системного
    // «автоповорота», как окно Telegram Android (активность без фиксации; вернуть свободный поворот Telegram ставит
    // `SCREEN_ORIENTATION_UNSPECIFIED`, `GroupCallActivity.java:1165`), закрыли просмотр — снова портрет. Планшет/TV
    // (smallest width >= 600dp) не закреплён вовсе — не трогаем. Ответ — действует ли закреп: клиент тогда держит
    // телефонную раскладку, пока экран в альбомной. Смена ориентации активность не пересоздаёт (`configChanges` манифеста).
    @JavascriptInterface
    fun setViewerRotation(on: Boolean): Boolean {
      if (resources.configuration.smallestScreenWidthDp >= 600) return false
      runOnUiThread {
        this@MainActivity.requestedOrientation =
          if (on) android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
          else android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
      }
      return true
    }

    // Геопозиция в ленте ЛС (G69, 14.10): «открыть во внешних картах» — ACTION_VIEW по `geo:` (приложение карт, как
    // Telegram `LocationActivity` → «Open in…»), нет такого приложения — запасная https-ссылка OpenStreetMap в браузере.
    // Для веб-ссылок из чата fallback пустой. false — ссылка не принята.
    @JavascriptInterface
    fun openExternalUri(uri: String, fallback: String): Boolean {
      val main = safeViewUri(uri) ?: return false
      val spare = safeViewUri(fallback)
      runOnUiThread {
        fun open(target: Uri): Boolean = try {
          val intent = Intent(Intent.ACTION_VIEW, target)
          if (target.scheme != "geo") intent.addCategory(Intent.CATEGORY_BROWSABLE)
          startActivity(intent)
          true
        } catch (_: ActivityNotFoundException) {
          false
        } catch (_: SecurityException) {
          false
        }
        if (!open(main) && (spare == null || !open(spare))) {
          android.widget.Toast.makeText(this@MainActivity, "Нет приложения для открытия ссылки", android.widget.Toast.LENGTH_SHORT).show()
        }
      }
      return true
    }

    // Геопозиция (15.10, приёмка 0.9.0): геолокация выключена в системе — WebView молчит до таймаута (20 с), поэтому
    // страница спрашивает сама и показывает окно «включите геолокацию» с переходом в настройки, как Telegram Android
    // (`ChatAttachAlertLocationLayout`: `isProviderEnabled(GPS_PROVIDER)` → `GpsDisabledAlertText` → `ACTION_LOCATION_SOURCE_SETTINGS`).
    // Ошибка опроса — «включена»: окно не должно врать.
    @JavascriptInterface
    fun locationEnabled(): Boolean = try {
      val lm = this@MainActivity.getSystemService(Context.LOCATION_SERVICE) as LocationManager
      LocationManagerCompat.isLocationEnabled(lm)
    } catch (_: Exception) {
      true
    }

    @JavascriptInterface
    fun openLocationSettings(): Boolean {
      runOnUiThread {
        try {
          startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
        } catch (_: ActivityNotFoundException) {
          try {
            startActivity(Intent(Settings.ACTION_SETTINGS))
          } catch (_: ActivityNotFoundException) {
          }
        }
      }
      return true
    }

    // --- Push (UnifiedPush) --- driven by the web client on mobile boot. registerForPush kicks off
    // distributor registration (ntfy); the resulting endpoint lands in prefs via UnifiedPushReceiver,
    // and the client polls getPushEndpoint() then POSTs it to /api/push/register with its auth token.
    @JavascriptInterface
    fun registerForPush() {
      runOnUiThread {
        try {
          org.unifiedpush.android.connector.UnifiedPush.registerAppWithDialog(this@MainActivity)
        } catch (e: Exception) {
          android.util.Log.w("GusVoicePush", "registerForPush failed", e)
        }
      }
    }

    @JavascriptInterface
    fun getPushEndpoint(): String =
      getSharedPreferences(UnifiedPushReceiver.PREFS, MODE_PRIVATE)
        .getString(UnifiedPushReceiver.KEY_ENDPOINT, "") ?: ""

    // True if at least one UnifiedPush distributor (e.g. the ntfy app) is installed — the client shows
    // an "install ntfy" hint otherwise.
    @JavascriptInterface
    fun hasPushDistributor(): Boolean =
      org.unifiedpush.android.connector.UnifiedPush.getDistributors(this@MainActivity).isNotEmpty()

    @JavascriptInterface
    fun unregisterPush() {
      runOnUiThread {
        try {
          org.unifiedpush.android.connector.UnifiedPush.unregisterApp(this@MainActivity)
        } catch (e: Exception) {
          android.util.Log.w("GusVoicePush", "unregisterPush failed", e)
        }
      }
    }

    // --- Embedded push distributor --- the multi-instance path: no separate ntfy app. The client
    // passes the instance's ntfy base (from /config.json discovery); we pick a stable random topic,
    // start the foreground socket service, and return the endpoint (https://<base>/<topic>) for the
    // client to POST to /api/push/register. Reused across calls (topic persists in prefs).
    @JavascriptInterface
    fun enableEmbeddedPush(ntfyBase: String): String {
      // Сборка Google Play (#247): службы распространителя в манифесте нет — пуши идут через FCM (`storePush*`).
      if (!StorePush.EMBEDDED_DISTRIBUTOR) return ""
      val base = ntfyBase.trim().trimEnd('/')
      if (base.isEmpty()) return ""
      val prefs = getSharedPreferences(UnifiedPushReceiver.PREFS, MODE_PRIVATE)
      var topic = prefs.getString(PushDistributorService.KEY_TOPIC, "").orEmpty()
      if (topic.isEmpty()) {
        topic = "up" + java.util.UUID.randomUUID().toString().replace("-", "")
        prefs.edit().putString(PushDistributorService.KEY_TOPIC, topic).apply()
      }
      prefs.edit().putString(PushDistributorService.KEY_NTFY_BASE, base).apply()
      runOnUiThread { PushDistributorService.refresh(this@MainActivity) }
      return "$base/$topic"
    }

    // Есть ли в этой сборке встроенный распространитель (#247): в сборке Google Play — нет. Клиент без него идёт к
    // внешнему UnifiedPush; старый APK метода не знает — у него распространитель есть всегда.
    @JavascriptInterface
    fun embeddedPushAllowed(): Boolean = StorePush.EMBEDDED_DISTRIBUTOR

    // --- Пуши магазина (#247): Google FCM в сборке Google Play (`src/play/java/.../StorePush.kt`); в F-Droid-сборке
    // заглушка (`src/fdroid/java/...`) — всегда «нет». Клиент: `storePushAvailable` → `storePushStart` → опрос
    // `storePushEndpoint` → `/api/push/register`; выход — `storePushStop`.
    @JavascriptInterface
    fun storePushAvailable(): Boolean = StorePush.available(this@MainActivity)

    @JavascriptInterface
    fun storePushStart() {
      runOnUiThread { StorePush.start(this@MainActivity) }
    }

    @JavascriptInterface
    fun storePushEndpoint(): String = StorePush.endpoint(this@MainActivity)

    @JavascriptInterface
    fun storePushStop() {
      runOnUiThread { StorePush.stop(this@MainActivity) }
    }

    @JavascriptInterface
    fun disableEmbeddedPush() {
      getSharedPreferences(UnifiedPushReceiver.PREFS, MODE_PRIVATE).edit()
        .remove(PushDistributorService.KEY_NTFY_BASE)
        .remove(PushDistributorService.KEY_TOPIC)
        .apply()
      runOnUiThread { PushDistributorService.refresh(this@MainActivity) }
    }

    @JavascriptInterface
    fun prepareGuestPush(deviceId: String, instanceId: String, ntfyBase: String): String = try {
      GuestPushRoutes.prepare(applicationContext, deviceId, instanceId, ntfyBase)
    } catch (_: Exception) { "" }

    @JavascriptInterface
    fun setGuestPushRoutes(json: String): Boolean = try {
      GuestPushRoutes.replace(applicationContext, json)
    } catch (_: Exception) { false }

    @JavascriptInterface
    fun hasGuestPushRoute(deviceId: String, instanceId: String, until: String): Boolean = try {
      GuestPushRoutes.confirmed(applicationContext, deviceId, instanceId, until.toLong())
    } catch (_: Exception) { false }

    // Ключи шифрования пуша этого телефона (#213, WebPush): открытый ключ и секрет для регистрации на
    // бэкенде. Закрытый ключ остаётся в `PushCrypto`. "" — не вышло создать ключи (регистрация без них).
    @JavascriptInterface
    fun pushKeys(): String = try {
      PushCrypto.keysJson(this@MainActivity)
    } catch (e: Exception) {
      android.util.Log.w("GusVoicePush", "pushKeys failed", e)
      ""
    }

    // Уведомления как у Telegram (Р1, G17): признаки для регистрации пуша и адрес/токен для «Ответить» из шторки.
    @JavascriptInterface
    fun notifCaps(): String = NotifAuth.CAPS_JSON

    @JavascriptInterface
    fun setNotifAuth(json: String) {
      NotifAuth.set(this@MainActivity, json)
    }

    @JavascriptInterface
    fun embeddedPushEndpoint(): String {
      val prefs = getSharedPreferences(UnifiedPushReceiver.PREFS, MODE_PRIVATE)
      val base = prefs.getString(PushDistributorService.KEY_NTFY_BASE, "").orEmpty()
      val topic = prefs.getString(PushDistributorService.KEY_TOPIC, "").orEmpty()
      return if (base.isNotEmpty() && topic.isNotEmpty()) "$base/$topic" else ""
    }

    // Deep-link (#118): return the pending target ("dm:<id>" / "ch:<serverId>:<channelId>") from a
    // notification tap AND clear it, so the client navigates exactly once. "" when there's nothing.
    @JavascriptInterface
    fun consumePendingDeepLink(): String {
      val prefs = getSharedPreferences(UnifiedPushReceiver.PREFS, MODE_PRIVATE)
      val link = prefs.getString(UnifiedPushReceiver.KEY_DEEPLINK, "") ?: ""
      if (link.isNotEmpty()) prefs.edit().remove(UnifiedPushReceiver.KEY_DEEPLINK).apply()
      if (link.startsWith("guest:")) {
        val parts = link.split(':')
        if (parts.size != 5 || !GuestPushRoutes.validTap(applicationContext, parts[1], parts[2], parts[3], parts[4])) return ""
        return "fed:" + parts.drop(2).joinToString(":")
      }
      return link
    }
  }

  companion object {
    // Живой WebView страницы для действий из уведомления голоса (#156, `VoiceActionReceiver.kt`): приёмник живёт вне
    // активности, а ей самой ссылка нужна только как `webViewRef`. Слабая — пересоздание активности не держит старую.
    @Volatile private var liveWebView: WeakReference<WebView>? = null

    /**
     * Отдать странице действие микрофона (`window.__gvMicAction`, `nativeMicActions.ts`). [action] — только из перечня
     * `VoiceActionReceiver`, в строку JS попадает как есть. false — страницы нет (процесс поднят без активности).
     */
    fun sendMicAction(action: String): Boolean {
      val wv = liveWebView?.get() ?: return false
      wv.post { wv.evaluateJavascript("window.__gvMicAction && window.__gvMicAction('$action')", null) }
      return true
    }

    /**
     * Адрес пуша магазина сменился (#247, новый токен FCM, `StorePush.saveToken`): странице — перерегистрироваться
     * (`window.__gvPushEndpointChanged`, `nativeUnifiedPush.ts`). Зовётся с любого потока. false — страницы нет.
     */
    fun sendPushEndpointChanged(): Boolean {
      val wv = liveWebView?.get() ?: return false
      wv.post { wv.evaluateJavascript("window.__gvPushEndpointChanged && window.__gvPushEndpointChanged()", null) }
      return true
    }
  }
}
