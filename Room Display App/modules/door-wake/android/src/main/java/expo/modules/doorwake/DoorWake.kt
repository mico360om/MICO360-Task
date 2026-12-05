package expo.modules.doorwake

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager

/**
 * MICO360 Room Display — screen-on hours (5 Dec 2026). Outside the room's hours the app lets the tablet switch its
 * screen off; this alarm wakes it at the start of the next hours (the app works the time out from the room's hours
 * in the building's time zone). The time is kept so a restart of the tablet sets the alarm again.
 */
object DoorWake {
  private const val PREFS = "mico360_door_wake"
  private const val KEY_AT = "wakeAt"
  private const val REQUEST = 7301

  fun wakeAction(context: Context) = "${context.packageName}.WAKE_DOOR"

  private fun pending(context: Context): PendingIntent {
    val intent = Intent(context, DoorWakeReceiver::class.java).setAction(wakeAction(context))
    return PendingIntent.getBroadcast(context, REQUEST, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun canExact(context: Context): Boolean {
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
  }

  /** Wake the screen at atMs (epoch ms). "exact", or "inexact" when Android allows no exact alarm (a few minutes late). */
  fun schedule(context: Context, atMs: Long): String {
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    prefs(context).edit().putLong(KEY_AT, atMs).apply()
    val pi = pending(context)
    return if (canExact(context)) {
      am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
      "exact"
    } else {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
      "inexact"
    }
  }

  fun cancel(context: Context) {
    prefs(context).edit().remove(KEY_AT).apply()
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    am.cancel(pending(context))
  }

  /** The kept time (0: none). */
  fun scheduledAt(context: Context): Long = prefs(context).getLong(KEY_AT, 0L)

  fun forget(context: Context) {
    prefs(context).edit().remove(KEY_AT).apply()
  }

  /** Switch the screen on now and bring the door screen to the front. */
  fun wakeNow(context: Context) {
    try {
      val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      @Suppress("DEPRECATION")
      val lock = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP or PowerManager.ON_AFTER_RELEASE, "mico360:doorwake")
      lock.acquire(15_000L)
    } catch (_: Exception) {
    }
    try {
      val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
      open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      context.startActivity(open)
    } catch (_: Exception) {
      // Not allowed from the background on this tablet (see SETUP.md): the screen is on; the door is still on top.
    }
  }
}
