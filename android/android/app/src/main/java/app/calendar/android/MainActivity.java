package app.calendar.android;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CalendarBarsPlugin.class);
        registerPlugin(CalendarNotifyPlugin.class);
        registerPlugin(CalendarFilesPlugin.class);
        registerPlugin(CalendarHttpPlugin.class);
        registerPlugin(CalendarSecretsPlugin.class);
        registerPlugin(CalendarUpdaterPlugin.class);
        registerPlugin(CalendarIncomingPlugin.class);
        registerPlugin(CalendarWherePlugin.class);
        super.onCreate(savedInstanceState);
        fastestRefresh();
        CalendarIncomingPlugin.deliver(this, getIntent());
    }

    // Opened again from another app while it runs (singleTask): an event to add, a file, a link.
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        CalendarIncomingPlugin.deliver(this, intent);
    }

    // Ask for the screen's fastest refresh rate at its current size: some phones keep an app at 60 Hz unless it asks.
    // The phone may still lower it to save power.
    private void fastestRefresh() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        Display display = getWindowManager().getDefaultDisplay();
        Display.Mode now = display.getMode(), best = now;
        for (Display.Mode m : display.getSupportedModes()) {
            if (m.getPhysicalWidth() == now.getPhysicalWidth() && m.getPhysicalHeight() == now.getPhysicalHeight()
                    && m.getRefreshRate() > best.getRefreshRate()) best = m;
        }
        if (best == now) return;
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.preferredDisplayModeId = best.getModeId();
        getWindow().setAttributes(lp);
    }
}
