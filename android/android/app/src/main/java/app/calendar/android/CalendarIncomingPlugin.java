package app.calendar.android;

import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * Calendar opened from another app (src/core/incoming.js): another app's "Add to calendar" (an INSERT intent with the
 * event's title, times, place and notes), an .ics file opened with Calendar, or a webcal:// link. Each becomes an
 * address the page understands, sent as "incoming" (kept until the page listens, when Calendar was started by it).
 */
@CapacitorPlugin(name = "CalendarIncoming")
public class CalendarIncomingPlugin extends Plugin {
    private static String pending;
    private static CalendarIncomingPlugin live;

    @Override
    public void load() {
        live = this;
        if (pending != null) { send(pending); pending = null; }
    }

    static void deliver(android.content.Context c, Intent intent) {
        String url = addressOf(c, intent);
        if (url == null) return;
        if (live != null) live.send(url); else pending = url;
    }

    /**
     * A place to go to (EventMap.vue, Navigate): a geo: address handed to the phone, which asks which app to use
     * (Google Maps, Waze or another), every time. Only geo: addresses.
     */
    @PluginMethod
    public void navigate(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("geo:")) { call.reject("not a place"); return; }
        try {
            Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            Intent pick = Intent.createChooser(view, "Navigate with");
            pick.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(pick);
            call.resolve();
        } catch (Exception e) { call.reject("no app for places"); }
    }

    private void send(String url) {
        JSObject o = new JSObject();
        o.put("url", url);
        notifyListeners("incoming", o, true);
    }

    private static String addressOf(android.content.Context c, Intent i) {
        if (i == null || i.getAction() == null) return null;
        String a = i.getAction();
        if (Intent.ACTION_INSERT.equals(a) || Intent.ACTION_EDIT.equals(a)) {
            Uri.Builder b = new Uri.Builder().scheme("calendar").authority("new");
            String title = i.getStringExtra("title"), where = i.getStringExtra("eventLocation"), notes = i.getStringExtra("description");
            long begin = i.getLongExtra("beginTime", -1), end = i.getLongExtra("endTime", -1);
            if (title != null) b.appendQueryParameter("title", title);
            if (where != null) b.appendQueryParameter("where", where);
            if (notes != null) b.appendQueryParameter("notes", notes.length() > 4000 ? notes.substring(0, 4000) : notes);
            if (begin > 0) b.appendQueryParameter("start", Long.toString(begin));
            if (end > 0) b.appendQueryParameter("end", Long.toString(end));
            if (i.getBooleanExtra("allDay", false)) b.appendQueryParameter("allDay", "true");
            return b.build().toString();
        }
        if (!Intent.ACTION_VIEW.equals(a) || i.getData() == null) return null;
        Uri d = i.getData();
        String s = d.getScheme() == null ? "" : d.getScheme().toLowerCase();
        if (s.equals("webcal") || s.equals("webcals")) return d.toString();
        if (s.equals("content") || s.equals("file")) {
            try (InputStream in = c.getContentResolver().openInputStream(d); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                for (int n; (n = in.read(buf)) > 0; ) { out.write(buf, 0, n); if (out.size() > 1_000_000) return null; }
                return "calendar://ics?data=" + Base64.encodeToString(out.toByteArray(), Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
            } catch (Exception e) { return null; }
        }
        return null;
    }
}
