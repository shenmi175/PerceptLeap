package com.perceptleap.android.benchmark

import android.graphics.Rect
import android.os.SystemClock
import android.os.Trace
import android.view.InputDevice
import android.view.MotionEvent
import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.StartupTimingMetric
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.LargeTest
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.regex.Pattern

@LargeTest
@RunWith(AndroidJUnit4::class)
class WorkspaceBenchmark {
    @get:Rule val benchmarkRule = MacrobenchmarkRule()

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val arguments = InstrumentationRegistry.getArguments()
    private val iterations = arguments.getString("perceptleap.iterations")?.toIntOrNull()?.coerceIn(1, 50) ?: 10
    private val title = arguments.getString("perceptleap.noteTitle") ?: "PerceptLeap 长文档性能样本"
    private val fixtureId = arguments.getString("perceptleap.noteId")
    private val firstFixtureResult = arguments.getString("perceptleap.firstResultId")?.let { By.res("entry-note-" + it) }

    @Test
    fun coldStartSignedIn() = benchmarkRule.measureRepeated(
        packageName = APP,
        metrics = listOf(StartupTimingMetric(), FrameTimingMetric()),
        iterations = iterations,
        compilationMode = CompilationMode.Partial(),
        startupMode = StartupMode.COLD,
        setupBlock = {
            startActivityAndWait()
            returnToHome()
            pressHome()
        },
        measureBlock = {
            startActivityAndWait()
            requireObject(By.res("home-screen"), "已登录首页")
        },
    )

    @Test
    fun openDocumentFromSearch() = benchmarkRule.measureRepeated(
        packageName = APP,
        metrics = listOf(FrameTimingMetric()),
        iterations = iterations,
        compilationMode = CompilationMode.Partial(),
        setupBlock = { prepareSearch() },
        measureBlock = {
            clickResult()
            awaitDocument()
        },
    )

    @Test
    fun longDocumentScroll() = benchmarkRule.measureRepeated(
        packageName = APP,
        metrics = listOf(FrameTimingMetric()),
        iterations = iterations,
        compilationMode = CompilationMode.Partial(),
        setupBlock = { prepareOpenDocument() },
        measureBlock = {
            val document = requireObject(By.clazz("android.webkit.WebView"), "文档正文")
            val bounds = document.visibleBounds
            check(bounds.width() > 0 && bounds.height() > 0) { "正文没有可滚动的可视区域" }
            repeat(4) {
                check(device.swipe(bounds.centerX(), bounds.top + bounds.height() * 4 / 5,
                    bounds.centerX(), bounds.top + bounds.height() / 5, 18)) { "向下滚动事件未送达" }
            }
            repeat(4) {
                check(device.swipe(bounds.centerX(), bounds.top + bounds.height() / 5,
                    bounds.centerX(), bounds.top + bounds.height() * 4 / 5, 18)) { "向上滚动事件未送达" }
            }
            device.waitForIdle()
        },
    )

    @Test
    @SdkSuppress(minSdkVersion = 34)
    fun predictiveBackCommit() {
        requireGestureNavigation()
        var originalSearchBounds: Rect? = null
        benchmarkRule.measureRepeated(
            packageName = APP,
            metrics = listOf(FrameTimingMetric()),
            iterations = iterations,
            compilationMode = CompilationMode.Partial(),
            setupBlock = { originalSearchBounds = prepareReturnDocument() },
            measureBlock = {
                edgeGesture(commit = true)
                SystemClock.sleep(RETURN_CAPTURE_TAIL_MS)
                requireObject(By.res("search-screen"), "返回后的搜索列表")
                val restoredBounds = requireObject(resultSelector(), "原位置的同一条搜索结果").visibleBounds
                check(restoredBounds == originalSearchBounds) { "返回后搜索结果位置发生变化" }
                check(!device.hasObject(By.clazz("android.webkit.WebView"))) { "返回后正文仍占据窗口" }
                recordOutcome("commit")
            },
        )
    }

    @Test
    @SdkSuppress(minSdkVersion = 34)
    fun predictiveBackCancel() {
        requireGestureNavigation()
        benchmarkRule.measureRepeated(
            packageName = APP,
            metrics = listOf(FrameTimingMetric()),
            iterations = iterations,
            compilationMode = CompilationMode.Partial(),
            setupBlock = { prepareReturnDocument() },
            measureBlock = {
                edgeGesture(commit = false)
                SystemClock.sleep(RETURN_CAPTURE_TAIL_MS)
                awaitDocument()
                check(!device.hasObject(By.res("search-screen"))) { "取消手势后错误返回到了搜索页" }
                recordOutcome("cancel")
            },
        )
    }

    private fun MacrobenchmarkScope.prepareSearch() {
        startActivityAndWait()
        returnToHome()
        requireObject(By.res("tab-search"), "搜索入口").click()
        val field = requireObject(By.res("search-query"), "搜索输入")
        field.text = title
        requireObject(By.res("search-submit"), "搜索提交").click()
        requireObject(By.res(Pattern.compile("entry-note-.*")), "搜索结果列表")
        fun hasScrolledResult() = device.hasObject(resultSelector()) &&
            firstFixtureResult?.let { !device.hasObject(it) } != false
        if (!hasScrolledResult()) {
            val list = requireObject(By.scrollable(true), "可滚动的搜索结果")
            var moves = 0
            while (!hasScrolledResult() && moves < 12) {
                list.scroll(Direction.DOWN, 0.72f)
                moves++
            }
        }
        check(hasScrolledResult()) { "搜索结果没有滚动到基准笔记" }
        device.waitForIdle()
    }

    private fun MacrobenchmarkScope.prepareOpenDocument() {
        prepareSearch()
        clickResult()
        awaitDocument()
    }

    private fun MacrobenchmarkScope.prepareReturnDocument(): Rect {
        // Return from the preceding cancellation before resetting the process, so the next launch
        // starts at home instead of restoring its previously open document.
        if (device.hasObject(By.res("editor-save-status"))) returnToHome()
        killProcess()
        prepareSearch()
        val result = requireObject(resultSelector(), "合成笔记搜索结果")
        val bounds = result.visibleBounds
        result.click()
        awaitDocument()
        device.waitForIdle()
        return bounds
    }

    private fun recordOutcome(outcome: String) {
        Trace.beginSection("PerceptLeap.BackOutcome.$outcome")
        Trace.endSection()
    }

    private fun returnToHome() {
        if (device.wait(Until.hasObject(By.res("editor-save-status")), 900)) device.pressBack()
        requireObject(By.res("tab-home"), "先登录测试账户并返回主界面").click()
        requireObject(By.res("home-screen"), "已登录首页")
    }

    private fun resultSelector(): BySelector = fixtureId?.let { By.res("entry-note-" + it) } ?: By.text(title)

    private fun clickResult() {
        requireObject(resultSelector(), "合成笔记搜索结果").click()
    }

    private fun awaitDocument() {
        requireObject(By.res("editor-save-status"), "编辑器状态栏")
        requireObject(By.clazz("android.webkit.WebView"), "本地正文 WebView")
        check(device.wait(Until.gone(By.text("正在载入正文")), 10_000)) { "正文尚未完成加载" }
    }

    private fun requireObject(selector: BySelector, description: String): UiObject2 =
        device.wait(Until.findObject(selector), 10_000) ?: error("未找到" + description)

    private fun requireGestureNavigation() {
        val mode = device.executeShellCommand("settings get secure navigation_mode").trim()
        assumeTrue("基准设备需要开启系统手势导航", mode == "2")
    }

    private fun edgeGesture(commit: Boolean) {
        val y = device.displayHeight * 0.48f
        val x = 1f
        val end = device.displayWidth * if (commit) 0.62f else 0.32f
        val downAt = SystemClock.uptimeMillis()
        fun touch(action: Int, horizontal: Float) {
            MotionEvent.obtain(downAt, SystemClock.uptimeMillis(), action, horizontal, y, 0).apply {
                source = InputDevice.SOURCE_TOUCHSCREEN
            }.use { event -> check(instrumentation.uiAutomation.injectInputEvent(event, true)) { "边缘触摸事件未送达" } }
        }
        touch(MotionEvent.ACTION_DOWN, x)
        for (step in 1..18) {
            SystemClock.sleep(12)
            touch(MotionEvent.ACTION_MOVE, x + (end - x) * step / 18)
        }
        if (commit) {
            SystemClock.sleep(20)
            touch(MotionEvent.ACTION_UP, end)
        } else {
            for (step in 17 downTo 0) {
                SystemClock.sleep(10)
                touch(MotionEvent.ACTION_MOVE, x + (end - x) * step / 18)
            }
            touch(MotionEvent.ACTION_CANCEL, x)
        }
    }

    private companion object {
        const val APP = "com.perceptleap.android.staging"
        // Begin after input injection returns. Perfetto sets the exact end from the app's terminal callback.
        const val RETURN_CAPTURE_TAIL_MS = 450L
    }
}

private inline fun <T> MotionEvent.use(block: (MotionEvent) -> T): T = try { block(this) } finally { recycle() }
