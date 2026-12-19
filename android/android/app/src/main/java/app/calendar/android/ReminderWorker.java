package app.calendar.android;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Every 15 minutes or so while Calendar is closed (Android's job scheduler, CalendarNotifyPlugin.schedule): asks the
 * server for the next day and a half of reminders and sets their alarms. A failed look waits for the next run.
 * A refused sign-in key stops the runs until the page hands over a new one.
 */
public class ReminderWorker extends JobService {
    private static final int MAX = 1024 * 1024;

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> { check(getApplicationContext()); jobFinished(params, false); }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return false; }

    static void check(Context c) {
        SharedPreferences p = CalendarNotifyPlugin.prefs(c);
        String server = p.getString("server", null), token = p.getString("token", null), device = p.getString("device", "");
        if (server == null || token == null || !p.getBoolean("on", false)) return;
        long now = System.currentTimeMillis();
        try {
            JSONObject r = new JSONObject(get(server + "/api/reminders?from=" + (now - 60_000) + "&to=" + (now + 36L * 3600_000), token, device));
            CalendarNotifyPlugin.arm(c, r.optJSONArray("reminders") != null ? r.optJSONArray("reminders") : new org.json.JSONArray());
        } catch (SignedOut e) {
            p.edit().remove("token").apply();
            CalendarNotifyPlugin.schedule(c);
        } catch (Exception e) {
            // server or network away for now: the alarms already set stay, and the next run looks again
        }
    }

    private static class SignedOut extends Exception {}

    private static String get(String url, String token, String device) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(15000);
        h.setReadTimeout(30000);
        if (!token.isEmpty()) h.setRequestProperty("Authorization", "Bearer " + token);
        // this phone's own reminder settings (each device has its own: server/reminders.js)
        if (!device.isEmpty()) h.setRequestProperty("X-Calendar-Device", device);
        try {
            int code = h.getResponseCode();
            if (code == 401) throw new SignedOut();
            if (code != 200) throw new Exception("server said " + code);
            try (InputStream in = h.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] b = new byte[8192];
                for (int n; (n = in.read(b)) > 0; ) {
                    if (out.size() + n > MAX) throw new Exception("answer too big");
                    out.write(b, 0, n);
                }
                return out.toString(StandardCharsets.UTF_8.name());
            }
        } finally { h.disconnect(); }
    }
}
