package app.calendar.android;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Saving a file the page made (a calendar's .ics, a backup): Android's own "save to" screen, so the person picks the
 * folder. A WebView can't download what the page made itself.
 */
@CapacitorPlugin(name = "CalendarFiles")
public class CalendarFilesPlugin extends Plugin {
    // { name, text, mime } → { saved: true } or { saved: false } when the person backed out
    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name", "calendar.ics").replaceAll("[\\\\/:*?\"<>|]", "_");
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("mime", "application/octet-stream")).putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, i, "saved");
    }

    @ActivityCallback
    private void saved(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() != null ? result.getData().getData() : null;
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) { call.resolve(new com.getcapacitor.JSObject().put("saved", false)); return; }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            if (out == null) throw new java.io.IOException("no stream");
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            call.resolve(new com.getcapacitor.JSObject().put("saved", true));
        } catch (Exception e) {
            call.reject("Couldn't save the file.");
        }
    }
}
