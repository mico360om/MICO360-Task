package expo.modules.doorwake

import android.content.Context
import android.os.Build
import android.view.WindowManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The app's side of the screen-on hours: set or clear the wake alarm, and let the door show over the lock screen. */
class DoorWakeModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No Android context")

  override fun definition() = ModuleDefinition {
    Name("DoorWake")

    AsyncFunction("schedule") { atMs: Double ->
      DoorWake.schedule(context, atMs.toLong())
    }

    Function("cancel") {
      DoorWake.cancel(context)
    }

    Function("scheduledAt") {
      DoorWake.scheduledAt(context).toDouble()
    }

    Function("canExact") {
      DoorWake.canExact(context)
    }

    /** Woken by the alarm, the door shows over the lock screen and switches the screen on as it comes to the front. */
    AsyncFunction("prepare") {
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      activity.runOnUiThread {
        try {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            activity.setShowWhenLocked(true)
            activity.setTurnScreenOn(true)
          } else {
            @Suppress("DEPRECATION")
            activity.window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
          }
        } catch (_: Exception) {
        }
      }
      true
    }
  }
}
