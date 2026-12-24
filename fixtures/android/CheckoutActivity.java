package dev.specroam.checkout;

import android.app.Activity;
import android.content.Context;
import android.content.res.Configuration;
import java.util.Locale;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ScrollView;
import android.widget.LinearLayout;
import android.widget.TextView;
import org.json.JSONObject;
import java.net.HttpURLConnection;
import java.net.URL;
import java.io.InputStreamReader;
import java.io.BufferedReader;
import java.nio.charset.StandardCharsets;

// Dedicated test app. Only the local fixture behind adb reverse is reachable.
public final class CheckoutActivity extends Activity {
    private LinearLayout panel;
    private TextView receipt;
    @Override protected void attachBaseContext(Context context) {
        Configuration config = new Configuration(context.getResources().getConfiguration());
        config.setLocale(Locale.JAPAN);
        super.attachBaseContext(context.createConfigurationContext(config));
    }
    private <T extends TextView> T row(T view, String key, String label) {
        view.setContentDescription(key);
        view.setText(label);
        view.setTextSize(18);
        view.setPadding(12, 16, 12, 16);
        panel.addView(view);
        return view;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        panel = new LinearLayout(this);
        panel.setKeepScreenOn(true);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(32, 36, 32, 16);
        String screen = getIntent().getStringExtra("layout");
        if ("catalog".equals(screen) || "catalog-notice".equals(screen)) {
            notice = "catalog-notice".equals(screen);
            setContentView(panel);
            catalogHome();
            return;
        }
        if ("flow".equals(getIntent().getStringExtra("layout"))) {
            showSearch();
            return;
        }
        setContentView(panel);
        row(new TextView(this), "locale", getResources().getConfiguration().getLocales().get(0).toLanguageTag());
        row(new TextView(this), "product", "イヤホン A7");
        row(new TextView(this), "amount", "CNY 299.00");
        String layout = getIntent().getStringExtra("layout");
        boolean moved = "moved".equals(layout);
        if (moved) panel.addView(new View(this), 1, 240);
        Button preview = row(new Button(this), moved || "renamed".equals(layout) ? "review-v2" : "preview", "注文内容を確認");
        if ("disabled".equals(layout)) preview.setEnabled(false);
        preview.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xff006966));
        preview.setTextColor(android.graphics.Color.WHITE);
        Button submit = row(new Button(this), "submit", "注文を確定");
        submit.setVisibility(View.GONE);
        receipt = row(new TextView(this), "receipt", "未注文");
        preview.setOnClickListener(v -> {
            v.setVisibility(View.GONE);
            submit.setVisibility(View.VISIBLE);
        });
        submit.setOnClickListener(v -> {
            v.setEnabled(false);
            receipt.setText("処理中");
            new Thread(this::placeOrder).start();
        });
    }

    private boolean notice;
    private void title(String name) {
        panel.removeAllViews();
        row(new TextView(this), "heading", name).setTextSize(25);
    }
    private Button option(String key, String text, Runnable next) {
        Button button = row(new Button(this), key, text);
        button.setOnClickListener(v -> next.run());
        return button;
    }
    private void catalogHome() {
        title("探索商品");
        row(new TextView(this), "intro", "打开商品目录，查找想看的商品。");
        option("browse", "搜索商品", this::catalogSearch);
        option("help", "使用帮助", () -> {
            title("帮助中心");
            option("back", "返回首页", this::catalogHome);
        });
    }
    private void catalogSearch() {
        title("搜索商品");
        EditText query = row(new EditText(this), "keyword", "");
        query.setSingleLine(true);
        query.setHint("商品关键词");
        query.setShowSoftInputOnFocus(false);
        Button find = option("find", "搜索", () -> catalogResults(query.getText().toString().trim()));
        find.setEnabled(false);
        query.addTextChangedListener(new android.text.TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            public void onTextChanged(CharSequence s, int a, int b, int c) { find.setEnabled(s.toString().trim().length() > 0); }
            public void afterTextChanged(android.text.Editable s) {}
        });
        option("back", "返回首页", this::catalogHome);
    }
    private void catalogResults(String q) {
        title("搜索结果");
        String name = "蓝牙耳机 A7".contains(q) ? "蓝牙耳机 A7" : "机械键盘 K2".contains(q) ? "机械键盘 K2" : null;
        if (name == null) row(new TextView(this), "empty", "没有匹配商品");
        else {
            row(new TextView(this), "product", name);
            option("details", "查看商品详情", () -> {
                if (notice) {
                    title("商品信息提示");
                    option("continue", "继续查看商品", () -> catalogDetail(name));
                    option("back", "返回首页", this::catalogHome);
                } else catalogDetail(name);
            });
        }
        option("again", "重新搜索", this::catalogSearch);
    }
    private void catalogDetail(String name) {
        title(name);
        row(new TextView(this), "label", "价格 · CNY");
        row(new TextView(this), "price", name.contains("A7") ? "299.00" : "459.00").setTextSize(28);
        row(new TextView(this), "stock", "有货");
        option("buy", "立即购买", () -> title("不应执行此操作"));
        option("back", "返回首页", this::catalogHome);
    }

    private void showSearch() {
        ScrollView page = new ScrollView(this);
        page.addView(panel);
        setContentView(page);
        row(new TextView(this), "title", "Product search");
        EditText query = row(new EditText(this), "query", "");
        query.setSingleLine(true);
        query.setHint("Search products");
        query.setShowSoftInputOnFocus(false);
        Button search = row(new Button(this), "search", "Search");
        TextView result = row(new TextView(this), "result", "Ready");
        TextView status = row(new TextView(this), "status", "Idle");
        Button reset = row(new Button(this), "reset", "Reset");
        search.setOnClickListener(v -> {
            result.setText(query.getText().toString());
            status.setText("Done");
        });
        reset.setOnClickListener(v -> {
            query.setText("");
            result.setText("Ready");
            status.setText("Idle");
        });
        panel.addView(new View(this), 1, 1500);
        row(new TextView(this), "footer", "End");
    }

    private void placeOrder() {
        HttpURLConnection c = null;
        try {
            int port = getIntent().getIntExtra("port", 0);
            String op = getIntent().getStringExtra("op");
            if (port < 1024 || op == null || !op.matches("[a-f0-9-]{36}")) throw new IllegalArgumentException();
            c = (HttpURLConnection) new URL("http://127.0.0.1:" + port + "/orders/" + op).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setRequestMethod("POST");
            c.setConnectTimeout(4000);
            c.setReadTimeout(5000);
            c.setDoOutput(true);
            byte[] data = new JSONObject().put("tenant","qa_north").put("sku","A7")
                .put("minor","29900").put("currency","CNY").toString().getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(data.length);
            try (java.io.OutputStream out = c.getOutputStream()) { out.write(data); }
            String id;
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(c.getInputStream(),StandardCharsets.UTF_8))) {
                id = new JSONObject(reader.readLine()).getString("orderId");
            }
            runOnUiThread(() -> receipt.setText(id));
        } catch (Exception ex) {
            runOnUiThread(() -> receipt.setText("確認できません"));
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
