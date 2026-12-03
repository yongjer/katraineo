package io.github.yongjer.katraineo.platform

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.graphics.Color
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class ShareFileArgs {
    lateinit var path: String
    lateinit var mimeType: String
}

@TauriPlugin
class PlatformPlugin(private val activity: Activity) : Plugin(activity) {
    override fun load(webView: WebView) {
        activity.runOnUiThread { keepClearOfSystemBars() }
    }

    /**
     * Keep the page between the status bar and the navigation bar, beside a camera cutout and above the keyboard.
     * Tauri's activity draws behind all of them, as Android 15 and later have every app do, and the webview of older
     * versions does not tell the page how much room they take.
     */
    private fun keepClearOfSystemBars() {
        val window = activity.window
        // what is behind the bars: the color of the app's own bars in its dark theme (theme-color in index.html)
        window.decorView.setBackgroundColor(Color.parseColor("#2e4158"))
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        val content = activity.findViewById<ViewGroup>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val taken = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(taken.left, taken.top, taken.right, taken.bottom)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(content)
    }

    /** Show the share sheet for a file. Done once it shows: what the user does there is not known. */
    @Command
    fun shareFile(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(ShareFileArgs::class.java)
            val file = File(args.path)
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
            val send = Intent(Intent.ACTION_SEND)
                .setType(args.mimeType)
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            // the share sheet itself may only read the file, for a preview, when it is here as well
            send.clipData = ClipData.newRawUri(file.name, uri)
            // not with this app, which takes game records too
            val chooser = Intent.createChooser(send, null)
                .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(activity.componentName))
            activity.startActivity(chooser)
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: e.toString())
        }
    }
}
