package app.calendar.android;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Updates from the project's GitHub releases (src/core/appUpdate.js): downloads the new APK into the app's cache,
 * checks its SHA-256 against the release's android-latest.json, and hands it to Android's installer, which always
 * asks the person to confirm. A notification shows how far the download is, then that it's ready or that it failed.
 * The downloaded file is remembered here, so after Android closes the app the page still offers Install instead of
 * downloading again.
 */
@CapacitorPlugin(name = "CalendarUpdater")
public class CalendarUpdaterPlugin extends Plugin {
    // its own channel, so updates can be silenced without touching reminders; low importance: a moving progress bar
    // must not sound or pop up
    private static final String CHANNEL = "updates";
    private static final int ID = 7005;
    private static final String PREFS = "calendar-updater", K_PATH = "path", K_VERSION = "version";
    // a download is running; static, because the plugin object is made again with the screen
    private static final AtomicBoolean DOWNLOADING = new AtomicBoolean(false);
    // each download's number: a thread whose number is no longer current was replaced or the app closed
    private static final AtomicLong GEN = new AtomicLong(0);

    @Override
    protected void handleOnDestroy() {
        if (DOWNLOADING.getAndSet(false)) {
            GEN.incrementAndGet();
            NotificationManagerCompat.from(getContext().getApplicationContext()).cancel(ID);
        }
        super.handleOnDestroy();
    }

    private SharedPreferences prefs() { return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    @SuppressWarnings("deprecation")
    private static long code(PackageInfo pi) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode;
    }

    private long installedCode() {
        try { return code(getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0)); }
        catch (Exception e) { return Long.MAX_VALUE; } // unknown: nothing counts as newer
    }

    /** This app's version, and whether it's a test build (signed with a throwaway key: Android won't install a
     *  release over it, so the page sends the person to the release page instead). */
    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        String version = "";
        try { version = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName; } catch (Exception e) { /* unknown */ }
        r.put("version", version);
        r.put("test", (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        call.resolve(r);
    }

    /** Whether the connection now is metered (mobile data), for "Only on Wi-Fi". */
    @PluginMethod
    public void metered(PluginCall call) {
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        JSObject r = new JSObject();
        r.put("metered", cm != null && cm.isActiveNetworkMetered());
        call.resolve(r);
    }

    /** The ready update is out of date (a newer release exists): its file is deleted and forgotten. */
    @PluginMethod
    public void discard(PluginCall call) {
        if (!DOWNLOADING.get()) {
            String path = prefs().getString(K_PATH, null);
            if (path != null) new File(path).delete();
            prefs().edit().clear().apply();
        }
        call.resolve();
    }

    /** The update downloaded earlier, if it's still there, is really that version and is newer than this one:
     *  {path, version}, or nothing. Anything else is forgotten (and its file deleted). */
    @PluginMethod
    public void staged(PluginCall call) {
        SharedPreferences sp = prefs();
        String path = sp.getString(K_PATH, null), version = sp.getString(K_VERSION, null);
        JSObject r = new JSObject();
        if (path != null && version != null) {
            File f = new File(path);
            PackageInfo pi = f.isFile() ? getContext().getPackageManager().getPackageArchiveInfo(path, 0) : null;
            if (pi != null && version.equals(pi.versionName) && getContext().getPackageName().equals(pi.packageName) && code(pi) > installedCode()) {
                r.put("path", path);
                r.put("version", version);
                call.resolve(r);
                return;
            }
            f.delete();
        }
        sp.edit().clear().apply();
        call.resolve(r);
    }

    private void channel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "App updates", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("A new version of Calendar while it downloads");
            ch.setShowBadge(false);
            ((NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE)).createNotificationChannel(ch);
        }
    }

    /** `pct` 0-100, or -1 while the size is unknown; `busy` false when done or failed. */
    private void notice(Context ctx, String title, String text, int pct, boolean busy) {
        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, 3, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(busy ? android.R.drawable.stat_sys_download : R.drawable.ic_stat_calendar)
            .setContentTitle(title)
            .setContentText(text)
            .setOngoing(busy)
            .setAutoCancel(!busy)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setContentIntent(pi);
        // goes by itself if nothing updates it for two minutes (the app ended without warning)
        if (busy) b.setProgress(100, Math.max(0, pct), pct < 0).setTimeoutAfter(120_000);
        try { NotificationManagerCompat.from(ctx).notify(ID, b.build()); } catch (SecurityException e) { /* notifications not allowed */ }
    }

    // only the project's own releases on GitHub
    private static boolean allowed(String url) {
        return url != null && url.startsWith("https://github.com/userofit123/calendar/releases/download/");
    }

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        String sha = call.getString("sha256");
        if (!allowed(url)) { call.reject("Not a Calendar release"); return; }
        if (sha == null || !sha.matches("[0-9a-fA-F]{64}")) { call.reject("No checksum"); return; }
        channel();
        String version = call.getString("version", "");
        String title = ("Downloading Calendar " + version).trim();
        if (!DOWNLOADING.compareAndSet(false, true)) { call.reject("Already downloading"); return; }
        final long gen = GEN.incrementAndGet();
        final Context ctx = getContext().getApplicationContext();
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        File[] old = ctx.getCacheDir().listFiles((d, n) -> n.startsWith("calendar-update") && n.endsWith(".apk"));
        if (old != null) for (File o : old) o.delete();
        final File out = new File(ctx.getCacheDir(), "calendar-update-" + gen + ".apk");
        notice(ctx, title, "Starting", -1, true);
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setInstanceFollowRedirects(true);
                c.setConnectTimeout(30_000);
                c.setReadTimeout(60_000);
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                try (InputStream in = c.getInputStream(); FileOutputStream fo = new FileOutputStream(out)) {
                    byte[] buf = new byte[65536];
                    int n;
                    long total = c.getContentLength(), done = 0, last = 0, lastNotice = 0;
                    while ((n = in.read(buf)) > 0) {
                        if (GEN.get() != gen) throw new InterruptedException("closed");
                        fo.write(buf, 0, n);
                        md.update(buf, 0, n);
                        done += n;
                        long now = System.currentTimeMillis();
                        if (now - last >= 250) {
                            last = now;
                            JSObject p = new JSObject();
                            p.put("loaded", done);
                            p.put("total", total);
                            notifyListeners("progress", p);
                        }
                        if (GEN.get() == gen && now - lastNotice >= 1000) {
                            lastNotice = now;
                            if (total > 0) { int pct = (int) (done * 100 / total); notice(ctx, title, pct + "%", pct, true); }
                            else notice(ctx, title, String.format(Locale.ROOT, "%.1f MB", done / 1e6), -1, true);
                        }
                    }
                }
                StringBuilder hex = new StringBuilder();
                for (byte b : md.digest()) hex.append(String.format(Locale.ROOT, "%02x", b));
                if (GEN.get() != gen) throw new InterruptedException("closed");
                if (!sha.equalsIgnoreCase(hex.toString())) {
                    out.delete();
                    if (GEN.compareAndSet(gen, gen + 1)) DOWNLOADING.set(false);
                    notice(ctx, "Update failed", "The download was damaged. Try again in Settings.", 0, false);
                    call.reject("The download was damaged. Try again.");
                    return;
                }
                JSObject r = new JSObject();
                r.put("path", out.getAbsolutePath());
                ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(K_PATH, out.getAbsolutePath()).putString(K_VERSION, version).apply();
                if (GEN.compareAndSet(gen, gen + 1)) DOWNLOADING.set(false);
                notice(ctx, "Update ready to install", "Open Calendar to install it", 0, false);
                call.resolve(r);
            } catch (InterruptedException e) {
                out.delete();
                call.reject("The app was closed during the download");
            } catch (Exception e) {
                out.delete();
                boolean shown = GEN.compareAndSet(gen, gen + 1);
                if (shown) { DOWNLOADING.set(false); notice(ctx, "Update failed", "The download didn't finish. Try again in Settings.", 0, false); }
                call.reject("Download failed: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void install(PluginCall call) {
        String path = call.getString("path");
        if (path == null) { call.reject("Nothing downloaded"); return; }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            // the first time: Android needs "Install unknown apps" allowed for Calendar
            Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(s);
            call.reject("allow");
            return;
        }
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", new File(path));
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        NotificationManagerCompat.from(getContext()).cancel(ID);
        call.resolve();
    }
}
