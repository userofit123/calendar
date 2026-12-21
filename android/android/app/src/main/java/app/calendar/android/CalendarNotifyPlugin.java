package app.calendar.android;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.provider.Settings;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Calendar's reminders as Android's own notifications (src/core/reminders.js).
 *  - The page hands over the next day's reminders whenever it looks (schedule): each gets an alarm of Android's own,
 *    so it goes off on time with the app closed (ReminderReceiver shows it).
 *  - While the app is closed, ReminderWorker asks the server every 15 minutes or so (Android's shortest repeat) for the
 *    next ones and sets their alarms, so new events and changes made elsewhere are reminded too.
 *  - After the phone restarts, BootReceiver sets the alarms again (Android forgets them).
 * Kept in "calendar-notify": the server and sign-in key, whether this phone wants them, the reminders set, the ones
 * already shown (so none shows twice).
 */
@CapacitorPlugin(name = "CalendarNotify", permissions = @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notes"))
public class CalendarNotifyPlugin extends Plugin {
    static final String PREFS = "calendar-notify";
    static final String CHANNEL = "reminders";
    private static final int JOB = 211;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    // Nothing here may throw: Capacitor leaves out a plugin whose load() fails.
    @Override
    public void load() {
        try { channel(getContext()); schedule(getContext()); } catch (RuntimeException e) { /* tried again on the next look */ }
    }

    static void channel(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel n = new NotificationChannel(CHANNEL, "Reminders", NotificationManager.IMPORTANCE_HIGH);
        n.setDescription("Reminders before your events.");
        c.getSystemService(NotificationManager.class).createNotificationChannel(n);
    }

    // "granted", "denied" or "prompt" (Android 13 and newer ask; before that it's allowed unless turned off in settings).
    private String permission() {
        boolean enabled = NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        if (Build.VERSION.SDK_INT < 33) return enabled ? "granted" : "denied";
        PermissionState s = getPermissionState("notes");
        if (s == PermissionState.GRANTED) return enabled ? "granted" : "denied";
        return s == PermissionState.DENIED ? "denied" : "prompt";
    }
    static boolean exact(Context c) {
        if (Build.VERSION.SDK_INT < 31) return true;
        return c.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    @PluginMethod
    public void state(PluginCall call) {
        JSObject r = new JSObject();
        r.put("perm", permission());
        r.put("exact", exact(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void request(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || permission().equals("granted")) { state(call); return; }
        requestPermissionForAlias("notes", call, "asked");
    }

    @PermissionCallback
    private void asked(PluginCall call) { state(call); }

    // Calendar's page in Android's settings: where a permission refused for good (location, notifications) is turned on
    @PluginMethod
    public void appSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    // { server, token, device, on }: what the closed app needs to look for reminders itself (device: this phone's id,
    // for its own reminder settings).
    @PluginMethod
    public void setup(PluginCall call) {
        SharedPreferences.Editor e = prefs(getContext()).edit();
        if (call.getData().has("server")) {
            String s = call.getString("server");
            if (s == null || s.isEmpty()) e.remove("server").remove("token");
            else e.putString("server", s.replaceAll("/+$", "")).putString("token", call.getString("token", "")).putString("device", call.getString("device", ""));
        }
        if (call.getData().has("on")) e.putBoolean("on", Boolean.TRUE.equals(call.getBoolean("on")));
        e.apply();
        if (!prefs(getContext()).getBoolean("on", false)) arm(getContext(), new JSONArray());
        schedule(getContext());
        call.resolve();
    }

    // { reminders: [{ id, at, title, body, start }] }: the next ones; their alarms replace the ones set before.
    @PluginMethod
    public void schedule(PluginCall call) {
        JSArray list = call.getArray("reminders", new JSArray());
        arm(getContext(), list);
        call.resolve();
    }

    // { id, title, body, at }: shown now (the test in Settings).
    @PluginMethod
    public void show(PluginCall call) {
        post(getContext(), call.getString("id", "test"), call.getString("title", "Calendar"), call.getString("body", ""), call.getLong("at", System.currentTimeMillis()), true);
        call.resolve();
    }

    // The 15-minute look while the app is closed: only while there is a server, a key and this phone wants them.
    static boolean schedule(Context c) {
        SharedPreferences p = prefs(c);
        JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (p.getString("server", null) == null || p.getString("token", null) == null || !p.getBoolean("on", false)) { js.cancel(JOB); return true; }
        for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == JOB) return true;
        try {
            return js.schedule(new JobInfo.Builder(JOB, new ComponentName(c, ReminderWorker.class))
                .setPeriodic(TimeUnit.MINUTES.toMillis(15))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .build()) == JobScheduler.RESULT_SUCCESS;
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static int code(String id) { return ("calendar-reminder:" + id).hashCode(); }
    private static PendingIntent alarmIntent(Context c, String id, String title, String body, long start, int flags) {
        Intent i = new Intent(c, ReminderReceiver.class).setAction("app.calendar.android.REMINDER")
            .putExtra("id", id).putExtra("title", title).putExtra("body", body).putExtra("start", start);
        return PendingIntent.getBroadcast(c, code(id), i, flags | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
    }

    // Sets an alarm for each reminder still to come, and takes away the ones set before that aren't in the list.
    static synchronized void arm(Context c, JSONArray list) {
        SharedPreferences p = prefs(c);
        AlarmManager am = c.getSystemService(AlarmManager.class);
        List<String> before = new ArrayList<>(Arrays.asList(p.getString("armed", "").split("\n")));
        List<String> now = new ArrayList<>();
        long t = System.currentTimeMillis();
        boolean on = p.getBoolean("on", false);
        for (int i = 0; on && i < Math.min(list.length(), 200); i++) {
            JSONObject r = list.optJSONObject(i);
            if (r == null) continue;
            String id = r.optString("id", "");
            long at = r.optLong("at", 0);
            if (id.isEmpty() || at < t - 60_000 || shown(c, id)) continue;
            PendingIntent pi = alarmIntent(c, id, r.optString("title", "Calendar"), r.optString("body", ""), r.optLong("start", at), PendingIntent.FLAG_UPDATE_CURRENT);
            try {
                if (Build.VERSION.SDK_INT >= 23 && exact(c)) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, Math.max(at, t), pi);
                else if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, Math.max(at, t), pi);
                else am.setExact(AlarmManager.RTC_WAKEUP, Math.max(at, t), pi);
                now.add(id);
            } catch (SecurityException e) { /* exact alarms taken back meanwhile: the next look sets them inexact */ }
        }
        for (String id : before) {
            if (id.isEmpty() || now.contains(id)) continue;
            PendingIntent old = alarmIntent(c, id, "", "", 0, PendingIntent.FLAG_NO_CREATE);
            if (old != null) { am.cancel(old); old.cancel(); }
        }
        p.edit().putString("armed", String.join("\n", now)).putString("list", list.toString()).apply();
    }

    static boolean shown(Context c, String id) {
        return Arrays.asList(prefs(c).getString("shown", "").split("\n")).contains(id);
    }

    // Shows one, once. Pressing it opens Calendar.
    static synchronized void post(Context c, String id, String title, String body, long start, boolean again) {
        SharedPreferences p = prefs(c);
        if (!again) {
            if (shown(c, id)) return;
            List<String> list = new ArrayList<>(Arrays.asList(p.getString("shown", "").split("\n")));
            list.add(0, id);
            p.edit().putString("shown", String.join("\n", list.subList(0, Math.min(list.size(), 300)))).apply();
        }
        if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return;
        channel(c);
        Intent open = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(c, code(id), open,
            PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        NotificationCompat.Builder n = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_calendar)
            .setContentTitle(title)
            .setContentText(body)
            // the day's summary has a line for each thing: shown whole when opened out
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(tap)
            .setAutoCancel(true);
        if (start > 0) n.setWhen(start).setShowWhen(true);
        try { NotificationManagerCompat.from(c).notify("reminder-" + id, 1, n.build()); } catch (SecurityException e) { /* permission taken back meanwhile */ }
    }
}
