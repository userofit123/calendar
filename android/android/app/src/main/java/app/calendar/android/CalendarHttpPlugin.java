package app.calendar.android;

import android.net.http.X509TrustManagerExtensions;
import android.text.TextUtils;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;
import javax.security.auth.x500.X500Principal;
import okhttp3.Dns;
import okhttp3.Handshake;
import okhttp3.Headers;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okhttp3.internal.tls.OkHostnameVerifier;

/**
 * The network for the calendars kept on this phone (src/phone/net.js): the page can't ask other sites itself (the
 * browser's cross-site rules), and CalDAV needs methods a page's fetch doesn't send (PROPFIND, REPORT). One request
 * at a time per call, redirects not followed (the page follows them, so each hop is seen), and the answer read up to
 * a size limit. With peer, the answer says which certificate the server showed and whether the phone trusts it, so
 * a home server's own certificate can be trusted by its fingerprint, as on the server (server/net.js). A redirect's answer says
 * whether the address was on the home network (home); with publicOnly, one that is there isn't asked at all.
 */
@CapacitorPlugin(name = "CalendarHttp")
public class CalendarHttpPlugin extends Plugin {
    private static final OkHttpClient BASE = new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).build();
    private static final ExecutorService POOL = Executors.newFixedThreadPool(6);

    @PluginMethod
    public void request(PluginCall call) {
        POOL.execute(() -> {
            try {
                call.resolve(send(call));
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "failed");
            }
        });
    }

    private static boolean needsBody(String method) {
        return method.equals("POST") || method.equals("PUT") || method.equals("PATCH") || method.equals("PROPPATCH") || method.equals("REPORT");
    }

    private JSObject send(PluginCall call) throws Exception {
        String url = call.getString("url");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) throw new Exception("blocked");
        String method = call.getString("method", "GET").toUpperCase(Locale.ROOT);
        JSObject headers = call.getObject("headers", new JSObject());
        String body = call.getString("body");
        int timeout = Math.max(1000, call.getInt("timeout", 20000));
        boolean insecure = Boolean.TRUE.equals(call.getBoolean("insecure", false));
        String ca = call.getString("ca");
        boolean anyName = Boolean.TRUE.equals(call.getBoolean("anyName", false));
        boolean peer = Boolean.TRUE.equals(call.getBoolean("peer", false));
        boolean noBody = Boolean.TRUE.equals(call.getBoolean("noBody", false));
        long max = call.getInt("max", 10_000_000);
        boolean publicOnly = Boolean.TRUE.equals(call.getBoolean("publicOnly", false));

        OkHttpClient.Builder b = BASE.newBuilder()
            .callTimeout(timeout, TimeUnit.MILLISECONDS)
            .connectTimeout(timeout, TimeUnit.MILLISECONDS)
            .readTimeout(timeout, TimeUnit.MILLISECONDS);
        // trusts any certificate, and keeps the one the server showed (read below with peer)
        TrustAll all = insecure ? new TrustAll() : null;
        if (insecure) {
            b.sslSocketFactory(context(all).getSocketFactory(), all).hostnameVerifier((h, s) -> true);
        } else if (ca != null && !ca.isEmpty()) {
            // a certificate the person said to trust: the only root this server is checked against
            X509TrustManager only = trustOnly(ca);
            b.sslSocketFactory(context(only).getSocketFactory(), only);
            if (anyName) b.hostnameVerifier((h, s) -> true);
        }
        Request.Builder rq = new Request.Builder().url(url);
        if (publicOnly) {
            // looked at before asking, and again as it connects (a name can lead elsewhere the second time)
            if (anyAtHome(InetAddress.getAllByName(rq.build().url().host()))) throw new Exception("blocked");
            b.dns(host -> {
                List<InetAddress> found = Dns.SYSTEM.lookup(host);
                if (anyAtHome(found.toArray(new InetAddress[0]))) throw new UnknownHostException("blocked");
                return found;
            });
        }
        OkHttpClient client = b.build();
        String type = "application/octet-stream";
        Iterator<String> keys = headers.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            String lower = k.toLowerCase(Locale.ROOT);
            // the network itself handles these (and unpacks gzip only when it asked for it)
            if (lower.equals("accept-encoding") || lower.equals("host") || lower.equals("content-length") || lower.equals("connection")) continue;
            String v = headers.optString(k, "");
            if (lower.equals("content-type")) type = v;
            rq.header(k, v);
        }
        RequestBody rb = null;
        if (!method.equals("GET") && !method.equals("HEAD") && (body != null || needsBody(method))) {
            rb = RequestBody.create(body != null ? body : "", MediaType.parse(type));
        }
        rq.method(method, rb);

        try (Response r = client.newCall(rq.build()).execute()) {
            JSObject out = new JSObject();
            out.put("status", r.code());
            out.put("url", r.request().url().toString());
            JSObject h = new JSObject();
            Headers hs = r.headers();
            for (String name : hs.names()) h.put(name.toLowerCase(Locale.ROOT), TextUtils.join(", ", hs.values(name)));
            out.put("headers", h);
            boolean redirect = r.code() >= 300 && r.code() < 400 && r.header("location") != null;
            if (redirect) out.put("home", anyAtHome(InetAddress.getAllByName(r.request().url().host())));
            String text = "";
            ResponseBody rbody = r.body();
            if (!noBody && !redirect && !method.equals("HEAD") && rbody != null) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                try (InputStream in = rbody.byteStream()) {
                    byte[] chunk = new byte[16384];
                    long total = 0;
                    int n;
                    while ((n = in.read(chunk)) != -1) {
                        total += n;
                        if (total > max) throw new Exception("it's too big");
                        buf.write(chunk, 0, n);
                    }
                }
                text = new String(buf.toByteArray(), StandardCharsets.UTF_8);
            }
            out.put("body", text);
            if (peer) {
                // The chain as the server sent it. Not the handshake's own list: OkHttp builds that by tracing the
                // chain to a root the trust manager knows, and the trust-anything one knows none, so it would fail.
                List<Certificate> chain = all != null && all.seen != null ? Arrays.asList((Certificate[]) all.seen) : null;
                if (chain == null) { Handshake hsk = r.handshake(); if (hsk != null) chain = hsk.peerCertificates(); }
                if (chain != null && !chain.isEmpty()) out.put("cert", certInfo(chain, r.request().url().host()));
            }
            return out;
        }
    }

    // ---- Addresses on this phone or the home network, and other non-public ones (as privateIp in server/net.js) ----

    static boolean anyAtHome(InetAddress[] all) {
        for (InetAddress a : all) if (atHome(a.getAddress())) return true;
        return false;
    }

    static boolean atHome(byte[] ip) {
        int[] b = new int[ip.length];
        for (int i = 0; i < b.length; i++) b[i] = ip[i] & 255;
        if (b.length == 4) {
            return b[0] == 0 || b[0] == 10 || b[0] == 127 || b[0] >= 224 || (b[0] == 100 && b[1] >= 64 && b[1] < 128) || (b[0] == 169 && b[1] == 254)
                || (b[0] == 172 && b[1] >= 16 && b[1] < 32) || (b[0] == 192 && b[1] == 168) || (b[0] == 198 && (b[1] == 18 || b[1] == 19));
        }
        // an IPv4 address inside: 6to4, NAT64 (how some mobile networks reach every IPv4 address), mapped or the old compatible form
        if (b[0] == 0x20 && b[1] == 0x02) return atHome(Arrays.copyOfRange(ip, 2, 6));
        boolean nat64 = b[0] == 0 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b;
        if (nat64 && b[4] == 0 && b[5] == 1) return true;
        boolean zero = true;
        for (int i = nat64 ? 4 : 0; i < (nat64 ? 12 : 10); i++) zero &= b[i] == 0;
        if (zero && (nat64 || (b[10] == b[11] && (b[10] == 0 || b[10] == 255)))) return atHome(Arrays.copyOfRange(ip, 12, 16));
        return (b[0] & 0xfe) == 0xfc || (b[0] == 0xfe && b[1] >= 0x80) || b[0] == 0xff;
    }

    // ---- Certificates ----

    private static SSLContext context(X509TrustManager tm) throws Exception {
        SSLContext c = SSLContext.getInstance("TLS");
        c.init(null, new TrustManager[] { tm }, null);
        return c;
    }

    private static X509TrustManager firstX509(TrustManagerFactory f) throws Exception {
        for (TrustManager t : f.getTrustManagers()) if (t instanceof X509TrustManager) return (X509TrustManager) t;
        throw new Exception("no trust manager");
    }

    private static X509TrustManager system() throws Exception {
        TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        f.init((KeyStore) null);
        return firstX509(f);
    }

    private static X509Certificate parse(String pem) throws Exception {
        String b64 = pem.replaceAll("-----(BEGIN|END) CERTIFICATE-----", "").replaceAll("\\s", "");
        byte[] der = Base64.decode(b64, Base64.DEFAULT);
        return (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(der));
    }

    private static X509TrustManager trustOnly(String pem) throws Exception {
        KeyStore ks = KeyStore.getInstance(KeyStore.getDefaultType());
        ks.load(null, null);
        ks.setCertificateEntry("trusted", parse(pem));
        TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        f.init(ks);
        return firstX509(f);
    }

    // { trusted, why, pem, fingerprint, name }: the top of the chain the server sent (what a person can choose to
    // trust: a home server's own root lasts, its leaf is renewed often), and whether the phone trusts the server as it is.
    private static JSObject certInfo(List<Certificate> chain, String host) throws Exception {
        X509Certificate[] xs = new X509Certificate[chain.size()];
        for (int i = 0; i < xs.length; i++) xs[i] = (X509Certificate) chain.get(i);
        X509Certificate top = xs[xs.length - 1];
        JSObject c = new JSObject();
        boolean trusted;
        String why = null;
        try {
            new X509TrustManagerExtensions(system()).checkServerTrusted(xs, xs[0].getPublicKey().getAlgorithm(), host);
            trusted = OkHostnameVerifier.INSTANCE.verify(host, xs[0]);
            if (!trusted) why = "The certificate is for another name";
        } catch (Exception e) {
            trusted = false;
            why = e.getMessage() != null ? e.getMessage() : "not trusted";
        }
        c.put("trusted", trusted);
        c.put("why", why);
        String b64 = Base64.encodeToString(top.getEncoded(), Base64.NO_WRAP);
        StringBuilder pem = new StringBuilder("-----BEGIN CERTIFICATE-----\n");
        for (int i = 0; i < b64.length(); i += 64) pem.append(b64, i, Math.min(b64.length(), i + 64)).append('\n');
        pem.append("-----END CERTIFICATE-----\n");
        c.put("pem", pem.toString());
        StringBuilder fp = new StringBuilder();
        for (byte x : MessageDigest.getInstance("SHA-256").digest(top.getEncoded())) {
            if (fp.length() > 0) fp.append(':');
            fp.append(String.format(Locale.ROOT, "%02X", x));
        }
        c.put("fingerprint", fp.toString());
        c.put("name", nameOf(top.getSubjectX500Principal()));
        return c;
    }

    private static String nameOf(X500Principal p) {
        String cn = "", o = "";
        for (String part : p.getName(X500Principal.RFC2253).split("(?<!\\\\),")) {
            if (part.startsWith("CN=") && cn.isEmpty()) cn = part.substring(3);
            else if (part.startsWith("O=") && o.isEmpty()) o = part.substring(2);
        }
        return !cn.isEmpty() ? cn : o;
    }

    // Only for a server the person chose to ask this way (the first look at a home server's certificate).
    private static class TrustAll implements X509TrustManager {
        volatile X509Certificate[] seen;

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) {}

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) { seen = chain; }

        @Override
        public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }
}
