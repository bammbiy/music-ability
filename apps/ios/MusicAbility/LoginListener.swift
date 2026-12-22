import Foundation
import Network

/// Receives Spotify's answer after the login. Spotify returns to
/// http://127.0.0.1:43117/callback, so this listens there, on this phone only,
/// while the login sheet is open.
final class LoginListener {
    private static let port: NWEndpoint.Port = 43117
    private static let page = """
    <!doctype html><html lang="ko"><meta charset="utf-8">\
    <meta name="viewport" content="width=device-width, initial-scale=1">\
    <meta http-equiv="refresh" content="0;url=musicability://done">\
    <title>Music Ability</title><body style="margin:0;padding:32px 24px;background:#eceef1;color:#15181c;font-family:sans-serif;line-height:1.6">\
    <h1 style="font-size:1.5rem">앱으로 돌아가세요</h1><p>Spotify의 응답을 앱에 전달했어요.</p>\
    <p><a style="display:inline-block;padding:12px 20px;border-radius:999px;background:#15181c;color:#fff;text-decoration:none" href="musicability://done">앱으로 돌아가기</a></p>
    """

    private let listener: NWListener
    private let onAnswer: (String) -> Void
    private var answered = false

    /// onAnswer gets "?code=...&state=..." once, on the main queue.
    init(onAnswer: @escaping (String) -> Void) throws {
        self.onAnswer = onAnswer
        let parameters = NWParameters.tcp
        parameters.allowLocalEndpointReuse = true
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: Self.port)
        listener = try NWListener(using: parameters)
        listener.newConnectionHandler = { [weak self] connection in
            connection.start(queue: .main)
            self?.receive(connection, Data())
        }
        listener.start(queue: .main)
    }

    func close() {
        listener.cancel()
    }

    private func receive(_ connection: NWConnection, _ received: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, done, error in
            let request = received + (data ?? Data())
            if request.range(of: Data("\r\n\r\n".utf8)) != nil {
                self?.answer(connection, String(decoding: request, as: UTF8.self))
            } else if done || error != nil || request.count > 16384 {
                connection.cancel()
            } else {
                self?.receive(connection, request)
            }
        }
    }

    private func answer(_ connection: NWConnection, _ request: String) {
        let parts = request.prefix { $0 != "\r\n" }.split(separator: " ")
        let isCallback = parts.count > 1 && parts[0] == "GET" && parts[1].hasPrefix("/callback?")
        let body = Data((isCallback ? Self.page : "").utf8)
        let head = "HTTP/1.1 \(isCallback ? "200 OK" : "404 Not Found")\r\nContent-Type: text/html; charset=utf-8\r\n"
            + "Referrer-Policy: no-referrer\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: \(body.count)\r\n\r\n"
        connection.send(content: Data(head.utf8) + body, completion: .contentProcessed { _ in connection.cancel() })
        if isCallback && !answered {
            answered = true
            onAnswer(String(parts[1].dropFirst("/callback".count)))
        }
    }
}
