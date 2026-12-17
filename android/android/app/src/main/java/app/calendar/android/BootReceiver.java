package app.calendar.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONArray;

/** The phone restarted (or the app was updated): Android forgot the reminders' alarms, so they are set again. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String a = i.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        try { CalendarNotifyPlugin.arm(c, new JSONArray(CalendarNotifyPlugin.prefs(c).getString("list", "[]"))); } catch (Exception e) { /* the next look sets them */ }
        CalendarNotifyPlugin.schedule(c);
    }
}
