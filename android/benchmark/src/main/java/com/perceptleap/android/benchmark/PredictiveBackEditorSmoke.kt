package com.perceptleap.android.benchmark

import android.os.Build
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
@SdkSuppress(minSdkVersion = 34)
class PredictiveBackEditorSmoke {
    @Test
    fun cancelOpenEditorGesture() {
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
        check(device.currentPackageName == "com.perceptleap.android.staging")
        check(device.executeShellCommand("settings get secure navigation_mode").trim() == "2") {
            "Enable the emulator's system gesture navigation before running the editor smoke"
        }
        if (Build.VERSION.SDK_INT == 34) {
            check(device.executeShellCommand("settings get global enable_back_animation").trim() == "1") {
                "Enable Android 14 system predictive back animation before running the editor smoke"
            }
        }
        check(!device.executeShellCommand("dumpsys input_method").contains("mInputShown=true")) {
            "The IME must be closed so the edge gesture reaches the displayed document"
        }
        check(device.hasObject(By.res("native-editor-toolbar"))) { "Open the staging fixture note in edit mode" }

        val start = 1f
        val end = device.displayWidth * 0.32f
        val height = device.displayHeight * 0.48f
        val downTime = SystemClock.uptimeMillis()

        fun inject(action: Int, x: Float) {
            val event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, height, 0)
            try {
                event.source = InputDevice.SOURCE_TOUCHSCREEN
                check(automation.injectInputEvent(event, true)) { "Unable to inject touchscreen event $action" }
            } finally {
                event.recycle()
            }
        }

        inject(MotionEvent.ACTION_DOWN, start)
        for (step in 1..18) {
            SystemClock.sleep(12)
            inject(MotionEvent.ACTION_MOVE, start + (end - start) * step / 18)
        }
        for (step in 17 downTo 0) {
            SystemClock.sleep(10)
            inject(MotionEvent.ACTION_MOVE, start + (end - start) * step / 18)
        }
        inject(MotionEvent.ACTION_CANCEL, start)
        SystemClock.sleep(360)
        check(device.hasObject(By.res("native-editor-toolbar"))) { "The cancelled gesture left edit mode" }
        check(!device.hasObject(By.res("search-screen"))) { "The cancelled gesture popped the document" }
    }
}
