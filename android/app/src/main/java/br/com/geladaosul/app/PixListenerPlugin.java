package br.com.geladaosul.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.provider.Settings;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

// Ponte entre a tela "Recebimentos Pix" do sistema e o PixListenerService.
// Usado por src/lib/pixListener.ts.
@CapacitorPlugin(name = "PixListener")
public class PixListenerPlugin extends Plugin {

    // App abriu: manda o que ficou na fila (ex.: celular estava sem internet)
    @Override
    public void load() {
        PixListenerService.flush(getContext());
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PixListenerService.PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context ctx = getContext();
        boolean granted = NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.getPackageName());
        SharedPreferences p = prefs();
        JSObject r = new JSObject();
        r.put("permissionGranted", granted);
        r.put("configured", !p.getString(PixListenerService.KEY_TOKEN, "").isEmpty());
        try {
            r.put("pending", new JSONArray(p.getString(PixListenerService.KEY_QUEUE, "[]")).length());
        } catch (Exception e) {
            r.put("pending", 0);
        }
        r.put("lastCaptured", p.getString(PixListenerService.KEY_LAST, ""));
        call.resolve(r);
    }

    @PluginMethod
    public void openPermissionSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void configure(PluginCall call) {
        String api = call.getString("apiBase", "");
        String token = call.getString("token", "");
        if (api.isEmpty() || token.isEmpty()) {
            call.reject("apiBase e token são obrigatórios");
            return;
        }
        prefs().edit()
            .putString(PixListenerService.KEY_API, api.replaceAll("/+$", ""))
            .putString(PixListenerService.KEY_TOKEN, token)
            .apply();
        // Garante que o Android (re)conecte o serviço depois da permissão
        try {
            PixListenerService.requestRebind(new ComponentName(getContext(), PixListenerService.class));
        } catch (Exception ignored) {
        }
        PixListenerService.flush(getContext());
        call.resolve();
    }

    @PluginMethod
    public void disable(PluginCall call) {
        prefs().edit().remove(PixListenerService.KEY_TOKEN).apply();
        call.resolve();
    }

    @PluginMethod
    public void flush(PluginCall call) {
        PixListenerService.flush(getContext());
        call.resolve();
    }
}
