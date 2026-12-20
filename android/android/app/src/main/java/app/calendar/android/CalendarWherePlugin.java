package app.calendar.android;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;

/**
 * The phone's place, for "Use my location" (src/core/places.js deviceArea): Android's own location service, asked
 * directly. The web page's navigator.geolocation asks Android only for a network fix, which many phones don't give
 * (Google's location accuracy off, or no Google services), so it failed with "didn't give its location".
 * Here: the newest fix any provider already has (a town is enough, so up to a day old), else one fresh fix from
 * the network, GPS or any other provider, whichever answers first, within 20 seconds.
 * Answers { lat, lon } or rejects with a code: "denied", "off" (location turned off on the phone), "none".
 */
@CapacitorPlugin(name = "CalendarWhere", permissions = @Permission(
    strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }, alias = "where"))
public class CalendarWherePlugin extends Plugin {
    private static final long DAY = 24L * 3600 * 1000;

    @PluginMethod
    public void where(PluginCall call) {
        if (getPermissionState("where") != PermissionState.GRANTED) requestPermissionForAlias("where", call, "asked");
        else find(call);
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        if (getPermissionState("where") == PermissionState.GRANTED) find(call);
        else call.reject("Location wasn't allowed.", "denied");
    }

    // Android's location settings page, where location is turned on for the whole phone
    @PluginMethod
    public void settings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { getContext().startActivity(i); } catch (RuntimeException e) { /* no such page on this phone */ }
        call.resolve();
    }

    @SuppressWarnings("MissingPermission")
    private void find(PluginCall call) {
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) { call.reject("This phone can't tell its location.", "none"); return; }
        List<String> on = new ArrayList<>();
        for (String p : lm.getProviders(true)) on.add(p);
        boolean anyOn = on.contains(LocationManager.NETWORK_PROVIDER) || on.contains(LocationManager.GPS_PROVIDER) || on.contains("fused");
        if (!anyOn) { call.reject("Location is turned off on this phone.", "off"); return; }
        Location best = null;
        for (String p : lm.getAllProviders()) {
            Location l;
            try { l = lm.getLastKnownLocation(p); } catch (RuntimeException e) { continue; }
            if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
        }
        if (best != null && System.currentTimeMillis() - best.getTime() < DAY) { answer(call, best); return; }
        // one fresh fix: whichever provider answers first
        Handler main = new Handler(Looper.getMainLooper());
        final boolean[] done = { false };
        final List<LocationListener> ls = new ArrayList<>();
        final Location stale = best;
        Runnable stop = () -> { for (LocationListener l : ls) try { lm.removeUpdates(l); } catch (RuntimeException e) { } };
        for (String p : on) {
            if (LocationManager.PASSIVE_PROVIDER.equals(p)) continue;
            LocationListener l = new LocationListener() {
                @Override public void onLocationChanged(Location loc) {
                    if (done[0]) return;
                    done[0] = true; stop.run(); answer(call, loc);
                }
                @Override public void onStatusChanged(String s, int st, Bundle b) {}
                @Override public void onProviderEnabled(String s) {}
                @Override public void onProviderDisabled(String s) {}
            };
            ls.add(l);
            try { lm.requestLocationUpdates(p, 0, 0, l, Looper.getMainLooper()); } catch (RuntimeException e) { /* that one can't */ }
        }
        main.postDelayed(() -> {
            if (done[0]) return;
            done[0] = true; stop.run();
            if (stale != null) answer(call, stale); // an older fix still gives the town
            else call.reject("This phone didn't find its location in time.", "none");
        }, 20000);
    }

    private void answer(PluginCall call, Location l) {
        JSObject o = new JSObject();
        o.put("lat", l.getLatitude());
        o.put("lon", l.getLongitude());
        call.resolve(o);
    }
}
