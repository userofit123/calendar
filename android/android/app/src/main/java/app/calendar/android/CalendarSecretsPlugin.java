package app.calendar.android;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/**
 * The passwords and keys of the calendars kept on this phone (src/phone/secrets.js), encrypted with a key that
 * Android's keystore holds: the key can be used by this app on this phone, and never read or copied off it.
 * AES-256-GCM; an encrypted value is base64 of the 12-byte IV and the ciphertext with its tag.
 * Android before 6 has no such keys: seal says no there, and the page keeps the value as it did before.
 */
@CapacitorPlugin(name = "CalendarSecrets")
public class CalendarSecretsPlugin extends Plugin {
    private static final String STORE = "AndroidKeyStore", ALIAS = "calendar-secrets", AES = "AES/GCM/NoPadding";
    private static final int IV = 12, TAG_BITS = 128;

    /** { values: [text] } → { values: [encrypted] }. Each one is opened again first, so nothing is handed back that can't be. */
    @PluginMethod
    public void seal(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) throw new Exception("no keystore keys");
            SecretKey k = key();
            if (k == null) k = newKey();
            JSArray in = call.getArray("values"), out = new JSArray();
            for (int i = 0; i < in.length(); i++) {
                String v = in.getString(i), s = encrypt(k, v);
                if (!v.equals(decrypt(k, s))) throw new Exception("not readable");
                out.put(s);
            }
            call.resolve(new JSObject().put("values", out));
        } catch (Exception e) {
            call.reject("Couldn't encrypt.");
        }
    }

    /** { values: [encrypted] } → { values: [text, or null for one that can't be opened] }. */
    @PluginMethod
    public void open(PluginCall call) {
        try {
            SecretKey k = key();
            JSArray in = call.getArray("values"), out = new JSArray();
            for (int i = 0; i < in.length(); i++) {
                Object v = JSONObject.NULL;
                try { if (k != null) v = decrypt(k, in.getString(i)); } catch (Exception e) { /* another key's, or damaged */ }
                out.put(v);
            }
            call.resolve(new JSObject().put("values", out));
        } catch (Exception e) {
            call.reject("Couldn't open.");
        }
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance(STORE);
        ks.load(null);
        return (SecretKey) ks.getKey(ALIAS, null);
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.M)
    private static SecretKey newKey() throws Exception {
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return g.generateKey();
    }

    private static String encrypt(SecretKey k, String v) throws Exception {
        Cipher c = Cipher.getInstance(AES);
        c.init(Cipher.ENCRYPT_MODE, k); // the keystore makes a new IV each time
        byte[] iv = c.getIV(), data = c.doFinal(v.getBytes(StandardCharsets.UTF_8));
        if (iv.length != IV) throw new Exception("unexpected IV");
        byte[] all = Arrays.copyOf(iv, IV + data.length);
        System.arraycopy(data, 0, all, IV, data.length);
        return Base64.encodeToString(all, Base64.NO_WRAP);
    }

    private static String decrypt(SecretKey k, String s) throws Exception {
        byte[] all = Base64.decode(s, Base64.NO_WRAP);
        Cipher c = Cipher.getInstance(AES);
        c.init(Cipher.DECRYPT_MODE, k, new GCMParameterSpec(TAG_BITS, all, 0, IV));
        return new String(c.doFinal(all, IV, all.length - IV), StandardCharsets.UTF_8);
    }
}
