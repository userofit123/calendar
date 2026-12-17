package app.calendar.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** A reminder's alarm went off (CalendarNotifyPlugin.arm): it shows, once, if this phone still wants them. */
public class ReminderReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (!"app.calendar.android.REMINDER".equals(i.getAction())) return;
        if (!CalendarNotifyPlugin.prefs(c).getBoolean("on", false)) return;
        String id = i.getStringExtra("id");
        if (id == null) return;
        String title = i.getStringExtra("title");
        CalendarNotifyPlugin.post(c, id, title != null ? title : "Calendar", i.getStringExtra("body") != null ? i.getStringExtra("body") : "", i.getLongExtra("start", 0), false);
    }
}
