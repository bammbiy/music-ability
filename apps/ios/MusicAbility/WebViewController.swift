import AuthenticationServices
import UIKit
import WebKit

/// Shows the pages packed into the app (apps/mobile/dist). The page asks this
/// class for the three things it cannot do itself: HTTP requests to the music
/// services, the Spotify login, and opening outside links.
final class WebViewController: UIViewController {
    private static let plate = UIColor(red: 0xEC / 255, green: 0xEE / 255, blue: 0xF1 / 255, alpha: 1)

    private var web: WKWebView!
    private var login: ASWebAuthenticationSession?
    private var listener: LoginListener?

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.plate

        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(PackedPages(), forURLScheme: PackedPages.scheme)
        configuration.userContentController.add(WeakMessageHandler(self), name: "native")
        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.isOpaque = false
        web.backgroundColor = Self.plate
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsBackForwardNavigationGestures = true
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor)
        ])

        var address = "\(PackedPages.scheme)://\(PackedPages.host)/app.html"
        #if DEBUG
        if CommandLine.arguments.contains("--smoke") { address += "?smoke=1" }
        #endif
        web.load(URLRequest(url: URL(string: address)!))
    }

    private func callPage(_ function: String, _ arguments: [Any]) {
        // JSON is valid JavaScript, so nothing in the arguments can run as code.
        guard let data = try? JSONSerialization.data(withJSONObject: arguments),
              let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("musicAbilityHost.\(function)(...\(json)); null")
    }

    private func open(_ address: String) {
        guard let url = URL(string: address), ["https", "http"].contains(url.scheme) else { return }
        UIApplication.shared.open(url)
    }

    /// The login page is a system browser sheet the app cannot look into.
    private func startLogin(_ address: String) {
        guard let url = URL(string: address), url.scheme == "https", url.host == "accounts.spotify.com" else { return }
        login?.cancel()
        listener?.close()
        do {
            listener = try LoginListener { [weak self] search in
                self?.callPage("loginCallback", [search])
            }
        } catch {
            let alert = UIAlertController(title: "로그인을 준비하지 못했어요", message: "잠시 뒤에 다시 눌러 주세요.", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "확인", style: .default))
            present(alert, animated: true)
            return
        }
        // The listener gets the answer; this scheme only closes the sheet.
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "musicability") { [weak self] _, _ in
            self?.listener?.close()
            self?.listener = nil
        }
        session.presentationContextProvider = self
        session.start()
        login = session
    }
}

extension WebViewController: WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              let text = message.body as? String,
              let body = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
        switch body["type"] as? String {
        case "http":
            let id = body["id"] as? Int ?? 0
            HttpBridge.send(body) { [weak self] result in
                DispatchQueue.main.async { self?.callPage("nativeResult", [id, result]) }
            }
        case "login":
            startLogin(body["url"] as? String ?? "")
        case "open":
            open(body["url"] as? String ?? "")
        case "log":
            #if DEBUG
            print("MusicAbility: \(body["text"] as? String ?? "")")
            fflush(stdout)
            #endif
        default:
            break
        }
    }
}

extension WebViewController: WKNavigationDelegate {
    // Only packed pages may load here, because they can reach the bridge.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let scheme = action.request.url?.scheme
        decisionHandler(scheme == PackedPages.scheme || scheme == "about" ? .allow : .cancel)
    }

    // iOS stops a page that uses too much memory in the background.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }
}

extension WebViewController: ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        view.window ?? ASPresentationAnchor()
    }
}

/// WKUserContentController keeps its handler alive; this breaks the cycle.
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    private weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
