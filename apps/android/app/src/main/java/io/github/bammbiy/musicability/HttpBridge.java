package io.github.bammbiy.musicability;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Sends the page's requests to the music services, and to no one else. */
final class HttpBridge {
    private static final Set<String> HOSTS = new HashSet<>(Arrays.asList(
            "accounts.spotify.com", "api.spotify.com", "musicbrainz.org",
            "query.wikidata.org", "en.wikipedia.org", "api.listenbrainz.org"));
    private static final int TIMEOUT_MS = 15_000;
    private static final int MAX_BYTES = 8 * 1024 * 1024;

    private HttpBridge() {}

    static JSONObject send(JSONObject request) {
        JSONObject result = new JSONObject();
        HttpURLConnection connection = null;
        try {
            URL url = new URL(request.getString("url"));
            if (!"https".equals(url.getProtocol()) || !HOSTS.contains(url.getHost())) {
                return result.put("error", "host_not_allowed");
            }
            connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setRequestMethod(request.getString("method"));
            JSONObject headers = request.getJSONObject("headers");
            for (Iterator<String> names = headers.keys(); names.hasNext(); ) {
                String name = names.next();
                connection.setRequestProperty(name, headers.getString(name));
            }
            if (!request.isNull("body")) {
                connection.setDoOutput(true);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(request.getString("body").getBytes(StandardCharsets.UTF_8));
                }
            }

            int status = connection.getResponseCode();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            JSONObject replyHeaders = new JSONObject();
            for (Map.Entry<String, List<String>> header : connection.getHeaderFields().entrySet()) {
                if (header.getKey() != null && !header.getKey().equalsIgnoreCase("set-cookie")) {
                    replyHeaders.put(header.getKey(), String.join(", ", header.getValue()));
                }
            }
            return result.put("body", stream == null ? "" : read(stream)).put("headers", replyHeaders).put("status", status);
        } catch (IOException | JSONException | RuntimeException error) {
            return failed(error);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static JSONObject failed(Exception error) {
        try {
            return new JSONObject().put("error", error.getClass().getSimpleName());
        } catch (JSONException impossible) {
            return new JSONObject();
        }
    }

    private static String read(InputStream stream) throws IOException {
        try (InputStream in = stream) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[16 * 1024];
            for (int count; (count = in.read(buffer)) != -1; ) {
                out.write(buffer, 0, count);
                if (out.size() > MAX_BYTES) throw new IOException("reply too large");
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
