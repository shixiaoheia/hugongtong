package com.hugongtong.pay;

import android.app.Activity;
import com.alipay.sdk.app.PayTask;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/** Bridge to the official client SDK. Only a server-issued order string is passed;
 * this module never signs orders, charges automatically, or treats a callback as settlement. */
public final class HgtAlipayModule extends ReactContextBaseJavaModule {
    private final AtomicBoolean busy = new AtomicBoolean(false);
    private final ReactApplicationContext context;

    public HgtAlipayModule(ReactApplicationContext context) {
        super(context);
        this.context = context;
    }

    @Override
    public String getName() {
        return "HgtAlipay";
    }

    @ReactMethod
    public void pay(String orderInfo, Promise promise) {
        if (orderInfo == null || orderInfo.trim().isEmpty()) {
            promise.reject("INVALID_ORDER", "没有收到有效的服务端支付订单");
            return;
        }
        Activity activity = context.getCurrentActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            promise.reject("NO_ACTIVITY", "支付页面不可用，请返回应用后重试");
            return;
        }
        if (!busy.compareAndSet(false, true)) {
            promise.reject("PAYMENT_BUSY", "已有支付窗口，请先完成或取消该支付");
            return;
        }
        new Thread(() -> {
            try {
                if (activity.isFinishing() || activity.isDestroyed()) {
                    promise.reject("NO_ACTIVITY", "支付页面已关闭，请查询订单状态");
                    return;
                }
                Map<String, String> result = new PayTask(activity).payV2(orderInfo, true);
                if (result == null || result.get("resultStatus") == null) {
                    promise.reject("PAYMENT_UNKNOWN", "支付结果未确认，请查询服务端订单状态");
                    return;
                }
                WritableMap payload = Arguments.createMap();
                payload.putString("resultStatus", result.get("resultStatus"));
                // Do not send signed result bodies or sensitive order details to logs or JS.
                promise.resolve(payload);
            } catch (Exception ex) {
                promise.reject("PAYMENT_UNKNOWN", "支付结果未确认，请查询服务端订单状态");
            } finally {
                busy.set(false);
            }
        }, "HgtAlipay").start();
    }
}
