import Foundation

/// Sends the page's requests to the music services, and to no one else.
enum HttpBridge {
    private static let hosts: Set<String> = [
        "accounts.spotify.com", "api.spotify.com", "musicbrainz.org",
        "query.wikidata.org", "en.wikipedia.org", "api.listenbrainz.org"
    ]
    private static let maxBytes = 8 * 1024 * 1024

    // Nothing is written to disk: no cookies, no cache.
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 15
        configuration.httpShouldSetCookies = false
        return URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }()

    static func send(_ message: [String: Any], reply: @escaping ([String: Any]) -> Void) {
        guard let url = URL(string: message["url"] as? String ?? ""),
              url.scheme == "https", let host = url.host, hosts.contains(host) else {
            reply(["error": "host_not_allowed"])
            return
        }
        var request = URLRequest(url: url)
        request.httpMethod = message["method"] as? String ?? "GET"
        for (name, value) in message["headers"] as? [String: String] ?? [:] {
            request.setValue(value, forHTTPHeaderField: name)
        }
        request.httpBody = (message["body"] as? String).map { Data($0.utf8) }

        session.dataTask(with: request) { data, response, error in
            guard let response = response as? HTTPURLResponse, let data, data.count <= maxBytes else {
                reply(["error": (error as? URLError).map { "url_error_\($0.errorCode)" } ?? "no_reply"])
                return
            }
            var headers: [String: String] = [:]
            for (name, value) in response.allHeaderFields {
                guard let name = name as? String, let value = value as? String, name.lowercased() != "set-cookie" else { continue }
                headers[name] = value
            }
            reply(["status": response.statusCode, "headers": headers, "body": String(decoding: data, as: UTF8.self)])
        }.resume()
    }

    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
        ) {
            completionHandler(nil)
        }
    }
}
