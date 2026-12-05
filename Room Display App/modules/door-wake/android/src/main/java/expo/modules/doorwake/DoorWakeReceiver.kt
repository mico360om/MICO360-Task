package expo.modules.doorwake

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** The wake alarm went off (switch the screen on), or the tablet restarted / the app was updated (set the alarm again). */
class DoorWakeReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (action == DoorWake.wakeAction(context)) {
      DoorWake.forget(context)
      DoorWake.wakeNow(context)
      return
    }
    if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
      val at = DoorWake.scheduledAt(context)
      if (at > System.currentTimeMillis()) DoorWake.schedule(context, at) else if (at > 0L) DoorWake.forget(context)
    }
  }
}
