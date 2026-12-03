package expo.modules.kiosklock

import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * MICO360 Room Display's kiosk lock. When the tablet was set up with this app as its "device owner" (SETUP.md), the
 * app pins itself (Android lock-task mode): no Home, no Back, no notifications. `leave` undoes it for good (the app
 * stops being the device owner) — the app only calls it after an administrator's pairing code was checked.
 */
class KioskLockModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No Android context")
  private val dpm: DevicePolicyManager
    get() = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
  private val admin: ComponentName
    get() = ComponentName(context, DoorAdminReceiver::class.java)

  override fun definition() = ModuleDefinition {
    Name("KioskLock")

    Function("isDeviceOwner") {
      dpm.isDeviceOwnerApp(context.packageName)
    }

    Function("isLocked") {
      val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      am.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE
    }

    AsyncFunction("start") {
      val owner = dpm.isDeviceOwnerApp(context.packageName)
      val activity = appContext.currentActivity
      if (owner && activity != null) {
        dpm.setLockTaskPackages(admin, arrayOf(context.packageName))
        activity.runOnUiThread {
          try {
            activity.startLockTask()
          } catch (_: Exception) {
          }
        }
      }
      owner && activity != null
    }

    AsyncFunction("leave") {
      val activity = appContext.currentActivity
      activity?.runOnUiThread {
        try {
          activity.stopLockTask()
        } catch (_: Exception) {
        }
      }
      val owner = dpm.isDeviceOwnerApp(context.packageName)
      if (owner) {
        dpm.setLockTaskPackages(admin, arrayOf())
        @Suppress("DEPRECATION")
        dpm.clearDeviceOwnerApp(context.packageName)
      }
      owner
    }
  }
}
