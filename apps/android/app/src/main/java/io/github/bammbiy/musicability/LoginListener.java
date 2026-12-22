package io.github.bammbiy.musicability;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.function.Consumer;

/**
 * Receives Spotify's answer after the login. Spotify returns to
 * http://127.0.0.1:43117/callback, so this listens there, on this phone only,
 * for one answer and at most ten minutes.
 */
final class LoginListener {
    private static final int PORT = 43117;
    private static final int LIFETIME_MS = 10 * 60 * 1000;
    private static final int READ_TIMEOUT_MS = 5_000;
    private static final String PAGE = "<!doctype html><html lang=\"ko\"><meta charset=\"utf-8\">"
            + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
            + "<meta http-equiv=\"refresh\" content=\"0;url=musicability://done\">"
            + "<title>Music Ability</title><body style=\"margin:0;padding:32px 24px;background:#eceef1;color:#15181c;font-family:sans-serif;line-height:1.6\">"
            + "<h1 style=\"font-size:1.5rem\">앱으로 돌아가세요</h1><p>Spotify의 응답을 앱에 전달했어요.</p>"
            + "<p><a style=\"display:inline-block;padding:12px 20px;border-radius:999px;background:#15181c;color:#fff;text-decoration:none\" href=\"musicability://done\">앱 열기</a></p>";

    private final ServerSocket server;

    LoginListener(Consumer<String> onAnswer) throws IOException {
        server = new ServerSocket();
        server.setReuseAddress(true);
        server.bind(new java.net.InetSocketAddress(InetAddress.getByAddress(new byte[] {127, 0, 0, 1}), PORT), 5);
        server.setSoTimeout(LIFETIME_MS);
        Thread thread = new Thread(() -> listen(onAnswer), "login-listener");
        thread.setDaemon(true);
        thread.start();
    }

    void close() {
        try {
            server.close();
        } catch (IOException ignored) {
            // Already closed.
        }
    }

    private void listen(Consumer<String> onAnswer) {
        try {
            while (true) {
                String search = null;
                // Throws when the lifetime runs out or close() is called.
                Socket accepted = server.accept();
                try (Socket socket = accepted) {
                    socket.setSoTimeout(READ_TIMEOUT_MS);
                    search = answer(socket);
                } catch (IOException ignored) {
                    // Browsers open spare connections and send nothing on them.
                }
                if (search != null) {
                    onAnswer.accept(search);
                    break;
                }
            }
        } catch (IOException ignored) {
            // Too late, a new login started, or the app is closing.
        } finally {
            close();
        }
    }

    /** Returns "?code=...&state=..." for the callback address, null for anything else. */
    private static String answer(Socket socket) throws IOException {
        BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
        String line = reader.readLine();
        for (String header = line; header != null && !header.isEmpty(); ) header = reader.readLine();
        boolean callback = line != null && line.startsWith("GET /callback?") && line.length() < 4096;
        byte[] body = (callback ? PAGE : "").getBytes(StandardCharsets.UTF_8);
        String head = "HTTP/1.1 " + (callback ? "200 OK" : "404 Not Found")
                + "\r\nContent-Type: text/html; charset=utf-8\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: "
                + body.length + "\r\n\r\n";
        socket.getOutputStream().write(head.getBytes(StandardCharsets.US_ASCII));
        socket.getOutputStream().write(body);
        socket.getOutputStream().flush();
        return callback ? line.split(" ")[1].substring("/callback".length()) : null;
    }
}
