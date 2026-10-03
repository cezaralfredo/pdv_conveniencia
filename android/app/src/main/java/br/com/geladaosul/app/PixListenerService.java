package br.com.geladaosul.app;

import android.app.Notification;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// Lê as notificações do app do banco (Itaú) que falam de Pix e manda pro
// sistema (POST /api/pix-notifications) com o token do aparelho. Roda pelo
// próprio Android, mesmo com o app Geladão fechado, depois que o usuário
// libera "Acesso a notificações" pro app. Só olha apps do Itaú — nada de
// outros apps sai do celular.
public class PixListenerService extends NotificationListenerService {

    static final String PREFS = "pix_listener";
    static final String KEY_API = "apiBase";
    static final String KEY_TOKEN = "deviceToken";
    static final String KEY_QUEUE = "queue";
    static final String KEY_LAST = "lastCaptured";
    private static final int MAX_QUEUE = 300;

    private static final ExecutorService SENDER = Executors.newSingleThreadExecutor();

    static boolean isBankPackage(String pkg) {
        return pkg != null && pkg.toLowerCase(Locale.ROOT).contains("itau");
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            if (!isBankPackage(sbn.getPackageName())) return;
            Notification n = sbn.getNotification();
            if (n == null || n.extras == null) return;
            Bundle ex = n.extras;
            String title = str(ex.getCharSequence(Notification.EXTRA_TITLE));
            String text = str(ex.getCharSequence(Notification.EXTRA_BIG_TEXT));
            if (text.isEmpty()) text = str(ex.getCharSequence(Notification.EXTRA_TEXT));
            String all = (title + " " + text).toLowerCase(Locale.ROOT);
            // Só notificação de Pix ou com valor em reais
            if (!all.contains("pix") && !all.contains("r$")) return;

            JSONObject item = new JSONObject();
            item.put("packageName", sbn.getPackageName());
            item.put("title", title);
            item.put("text", text);
            item.put("postedAt", sbn.getPostTime());
            enqueue(this, item);
            flush(this);
        } catch (Exception ignored) {
        }
    }

    private static String str(CharSequence cs) {
        return cs == null ? "" : cs.toString().trim();
    }

    static synchronized void enqueue(Context ctx, JSONObject item) throws Exception {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONArray q = new JSONArray(p.getString(KEY_QUEUE, "[]"));
        q.put(item);
        while (q.length() > MAX_QUEUE) q.remove(0);
        p.edit().putString(KEY_QUEUE, q.toString()).putString(KEY_LAST, item.toString()).apply();
    }

    // Envia a fila; o que falhar fica pra próxima notificação ou quando o app abrir
    static void flush(Context ctx) {
        final Context app = ctx.getApplicationContext();
        SENDER.execute(() -> {
            try {
                SharedPreferences p = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                String api = p.getString(KEY_API, "");
                String token = p.getString(KEY_TOKEN, "");
                if (api.isEmpty() || token.isEmpty()) return;
                JSONArray q;
                synchronized (PixListenerService.class) {
                    q = new JSONArray(p.getString(KEY_QUEUE, "[]"));
                }
                if (q.length() == 0) return;

                JSONObject body = new JSONObject();
                body.put("notifications", q);
                HttpURLConnection c = (HttpURLConnection) new URL(api + "/api/pix-notifications").openConnection();
                c.setRequestMethod("POST");
                c.setConnectTimeout(15000);
                c.setReadTimeout(15000);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                c.setRequestProperty("X-Device-Token", token);
                try (OutputStream os = c.getOutputStream()) {
                    os.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                int code = c.getResponseCode();
                c.disconnect();
                if (code >= 200 && code < 300) {
                    // Tira só o que foi enviado (pode ter chegado notificação nova no meio)
                    synchronized (PixListenerService.class) {
                        JSONArray now = new JSONArray(p.getString(KEY_QUEUE, "[]"));
                        JSONArray rest = new JSONArray();
                        for (int i = q.length(); i < now.length(); i++) rest.put(now.get(i));
                        p.edit().putString(KEY_QUEUE, rest.toString()).apply();
                    }
                }
            } catch (Exception ignored) {
            }
        });
    }
}
