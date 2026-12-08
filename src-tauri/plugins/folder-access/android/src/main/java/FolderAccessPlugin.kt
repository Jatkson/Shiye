package dev.prompt2app.shiye.folder

import android.app.Activity
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.view.WindowManager
import androidx.activity.result.ActivityResult
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.tauri.Logger
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

@InvokeArg
class UriArgs {
  lateinit var uri: String
}

@InvokeArg
class CopyArgs {
  lateinit var uri: String
  lateinit var dest: String
}

/**
 * 通过 Android 存储访问框架（SAF）选择文件夹、递归列出其中的文件，
 * 并把 content:// 文件复制到应用自己的数据目录，供 Rust 端以普通文件读取。
 */
@TauriPlugin
class FolderAccessPlugin(private val activity: Activity) : Plugin(activity) {
  private val maxDepth = 6
  private val maxEntries = 20000

  @Command
  fun pickFolder(invoke: Invoke) {
    try {
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
      intent.addFlags(
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
      )
      startActivityForResult(invoke, intent, "pickFolderResult")
    } catch (ex: Exception) {
      invoke.reject(ex.message ?: "无法打开文件夹选择器")
    }
  }

  @ActivityCallback
  fun pickFolderResult(invoke: Invoke, result: ActivityResult) {
    val ret = JSObject()
    if (result.resultCode != Activity.RESULT_OK || result.data?.data == null) {
      ret.put("uri", null)
      invoke.resolve(ret)
      return
    }
    val tree: Uri = result.data!!.data!!
    try {
      activity.contentResolver.takePersistableUriPermission(
        tree, Intent.FLAG_GRANT_READ_URI_PERMISSION
      )
    } catch (ex: Exception) {
      Logger.error("takePersistableUriPermission failed: ${ex.message}")
    }
    var name = ""
    try {
      val rootId = DocumentsContract.getTreeDocumentId(tree)
      val docUri = DocumentsContract.buildDocumentUriUsingTree(tree, rootId)
      name = queryName(docUri) ?: rootId.substringAfterLast(':').substringAfterLast('/')
    } catch (ex: Exception) {
      Logger.error("read folder name failed: ${ex.message}")
    }
    ret.put("uri", tree.toString())
    ret.put("name", name)
    invoke.resolve(ret)
  }

  @Command
  fun scanFolder(invoke: Invoke) {
    val args = invoke.parseArgs(UriArgs::class.java)
    Thread {
      try {
        val tree = Uri.parse(args.uri)
        val rootId = DocumentsContract.getTreeDocumentId(tree)
        val entries = JSArray()
        walk(tree, rootId, "", 0, entries)
        val ret = JSObject()
        ret.put("entries", entries)
        invoke.resolve(ret)
      } catch (ex: Exception) {
        invoke.reject("无法读取所选文件夹：${ex.message}")
      }
    }.start()
  }

  private fun walk(tree: Uri, docId: String, dir: String, depth: Int, out: JSArray) {
    if (depth > maxDepth || out.length() >= maxEntries) return
    val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
    val projection = arrayOf(
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
      DocumentsContract.Document.COLUMN_SIZE
    )
    val subDirs = ArrayList<Pair<String, String>>()
    activity.contentResolver.query(children, projection, null, null, null)?.use { c ->
      while (c.moveToNext()) {
        val id = c.getString(0) ?: continue
        val name = c.getString(1) ?: continue
        val mime = c.getString(2) ?: ""
        val size = if (c.isNull(3)) 0L else c.getLong(3)
        if (name.startsWith(".")) continue
        if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
          subDirs.add(Pair(id, if (dir.isEmpty()) name else "$dir/$name"))
        } else {
          val o = JSObject()
          o.put("uri", DocumentsContract.buildDocumentUriUsingTree(tree, id).toString())
          o.put("name", name)
          o.put("dir", dir)
          o.put("size", size)
          out.put(o)
          if (out.length() >= maxEntries) return
        }
      }
    }
    for ((id, path) in subDirs) {
      walk(tree, id, path, depth + 1, out)
    }
  }

  @Command
  fun copyFile(invoke: Invoke) {
    val args = invoke.parseArgs(CopyArgs::class.java)
    Thread {
      val dest = File(args.dest)
      val tmp = File(args.dest + ".part")
      try {
        dest.parentFile?.mkdirs()
        val input = activity.contentResolver.openInputStream(Uri.parse(args.uri))
          ?: throw IllegalStateException("文件无法打开")
        var total = 0L
        input.use { ins ->
          FileOutputStream(tmp).use { outs ->
            val buf = ByteArray(256 * 1024)
            while (true) {
              val n = ins.read(buf)
              if (n < 0) break
              outs.write(buf, 0, n)
              total += n
            }
            outs.fd.sync()
          }
        }
        if (dest.exists()) dest.delete()
        if (!tmp.renameTo(dest)) throw IllegalStateException("无法保存到应用目录")
        val ret = JSObject()
        ret.put("size", total)
        invoke.resolve(ret)
      } catch (ex: Exception) {
        tmp.delete()
        invoke.reject("复制文件失败：${ex.message}")
      }
    }.start()
  }

  @Command
  fun sha256(invoke: Invoke) {
    val args = invoke.parseArgs(UriArgs::class.java)
    Thread {
      try {
        val digest = MessageDigest.getInstance("SHA-256")
        val input = activity.contentResolver.openInputStream(Uri.parse(args.uri))
          ?: throw IllegalStateException("文件无法打开")
        input.use { stream ->
          val buffer = ByteArray(256 * 1024)
          while (true) {
            val count = stream.read(buffer)
            if (count < 0) break
            digest.update(buffer, 0, count)
          }
        }
        val hex = digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
        val ret = JSObject()
        ret.put("hex", hex)
        invoke.resolve(ret)
      } catch (ex: Exception) {
        invoke.reject("无法校验文件：${ex.message}")
      }
    }.start()
  }

  @InvokeArg
  class ImmersiveArgs {
    var enabled: Boolean = false
  }

  /** 阅读时隐藏状态栏和底部导航条，退出阅读后恢复。 */
  @Command
  fun setImmersive(invoke: Invoke) {
    val args = invoke.parseArgs(ImmersiveArgs::class.java)
    activity.runOnUiThread {
      try {
        val window = activity.window
        WindowCompat.setDecorFitsSystemWindows(window, !args.enabled)
        if (Build.VERSION.SDK_INT >= 28) {
          window.attributes = window.attributes.also {
            it.layoutInDisplayCutoutMode = if (args.enabled)
              WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            else
              WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT
          }
        }
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        if (args.enabled) {
          controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
          controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
          controller.show(WindowInsetsCompat.Type.systemBars())
        }
      } catch (ex: Exception) {
        Logger.error("setImmersive failed: ${ex.message}")
      }
      invoke.resolve()
    }
  }

  @Command
  fun battery(invoke: Invoke) {
    val ret = JSObject()
    try {
      val intent = activity.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
      val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
      val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
      val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
      ret.put("percent", if (level >= 0 && scale > 0) level * 100 / scale else -1)
      ret.put(
        "charging",
        status == BatteryManager.BATTERY_STATUS_CHARGING ||
          status == BatteryManager.BATTERY_STATUS_FULL
      )
    } catch (ex: Exception) {
      ret.put("percent", -1)
      ret.put("charging", false)
    }
    invoke.resolve(ret)
  }

  @Command
  fun displayName(invoke: Invoke) {
    val args = invoke.parseArgs(UriArgs::class.java)
    val ret = JSObject()
    try {
      ret.put("name", queryName(Uri.parse(args.uri)) ?: "")
    } catch (ex: Exception) {
      ret.put("name", "")
    }
    invoke.resolve(ret)
  }

  private fun queryName(uri: Uri): String? {
    activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
      ?.use { c ->
        if (c.moveToFirst() && !c.isNull(0)) return c.getString(0)
      }
    return null
  }
}
