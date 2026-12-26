import AuthenticationServices
import Capacitor
import Foundation
import Network

/// Requests with any method and bytes both ways, whole for sync's storage and in pieces for media.
/// The counterpart of Android's `InnRequestPlugin`.
@objc(InnRequestPlugin)
public class InnRequestPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "InnRequestPlugin"
    public let jsName = "InnRequest"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stream", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openBrowser", returnType: CAPPluginReturnPromise)
    ]

    private lazy var requests = InnRequests { [weak self] event in
        self?.notifyListeners("reply", data: event)
    }
    private let network = NWPathMonitor()
    private var signIn: ASWebAuthenticationSession?

    override public func load() {
        network.pathUpdateHandler = { [weak self] path in
            self?.notifyListeners(path.status == .satisfied ? "online" : "offline", data: [:])
        }
        network.start(queue: DispatchQueue(label: "app.thelazyinn.network"))
    }

    deinit { network.cancel() }

    @objc func request(_ call: CAPPluginCall) {
        guard let (id, request) = prepare(call, patience: 60) else { return }
        requests.whole(id, request, follow: call.getBool("followRedirects", false)) { result in
            switch result {
            case .success(let reply): call.resolve(reply)
            case .failure(let error): call.reject(error.localizedDescription)
            }
        }
    }

    @objc func stream(_ call: CAPPluginCall) {
        // A picture can take minutes before its first byte.
        guard let (id, request) = prepare(call, patience: 5 * 60) else { return }
        call.resolve()
        requests.inPieces(id, request, follow: call.getBool("followRedirects", false))
    }

    @objc func cancel(_ call: CAPPluginCall) {
        if let id = call.getString("id") { requests.cancel(id) }
        call.resolve()
    }

    /// Opens a sign-in page that comes back to `thelazyinn://`. Ends when the person is done there.
    @objc func openBrowser(_ call: CAPPluginCall) {
        guard let url = call.getString("url").flatMap(URL.init(string:)),
              url.scheme == "https" || url.scheme == "http" else {
            call.reject("A web address is required")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "thelazyinn") { [weak self] back, error in
                self?.signIn = nil
                if let back {
                    self?.notifyListeners("redirect", data: ["url": back.absoluteString])
                    call.resolve()
                } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                    call.reject("The sign-in was cancelled")
                } else {
                    call.reject(error?.localizedDescription ?? "The sign-in page didn't open")
                }
            }
            session.presentationContextProvider = self
            self.signIn = session
            if !session.start() {
                self.signIn = nil
                call.reject("The sign-in page didn't open")
            }
        }
    }

    /// Nil when the call was refused because something in it is missing or wrong.
    private func prepare(_ call: CAPPluginCall, patience: TimeInterval) -> (String, URLRequest)? {
        guard let id = call.getString("id"), let address = call.getString("url"),
              let method = call.getString("method") else {
            call.reject("A request needs an id, an address and a method")
            return nil
        }
        guard let url = URL(string: address), url.scheme == "https" || url.scheme == "http" else {
            call.reject("This is not a web address")
            return nil
        }
        var request = URLRequest(url: url, timeoutInterval: patience)
        request.httpMethod = method
        for (name, value) in call.getObject("headers") ?? [:] {
            request.setValue(value as? String ?? "\(value)", forHTTPHeaderField: name)
        }
        if method != "GET", let body = call.getString("body") {
            guard let bytes = Data(base64Encoded: body) else {
                call.reject("The body is not base64")
                return nil
            }
            request.httpBody = bytes
        }
        return (id, request)
    }
}

extension InnRequestPlugin: ASWebAuthenticationPresentationContextProviding {
    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.webView?.window ?? ASPresentationAnchor()
    }
}

/// The running requests. Everything about them happens on one queue.
final class InnRequests: NSObject, URLSessionDataDelegate {
    private final class Running {
        let id: String
        let task: URLSessionDataTask
        let follow: Bool
        let whole: ((Result<[String: Any], Error>) -> Void)?
        var reply: HTTPURLResponse?
        var body = Data()

        init(_ id: String, _ task: URLSessionDataTask, _ follow: Bool,
             _ whole: ((Result<[String: Any], Error>) -> Void)?) {
            self.id = id
            self.task = task
            self.follow = follow
            self.whole = whole
        }
    }

    private struct TooLarge: LocalizedError {
        var errorDescription: String? { "The reply is too large" }
    }

    private static let limit = 64 * 1024 * 1024

    private let tell: ([String: Any]) -> Void
    private let queue = OperationQueue()
    private var running: [Int: Running] = [:]
    private lazy var session: URLSession = {
        // Nothing is kept: no cookies, no cache, no logins.
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config, delegate: self, delegateQueue: queue)
    }()

    init(tell: @escaping ([String: Any]) -> Void) {
        self.tell = tell
        queue.maxConcurrentOperationCount = 1
    }

    func whole(_ id: String, _ request: URLRequest, follow: Bool,
               done: @escaping (Result<[String: Any], Error>) -> Void) {
        start(id, request, follow, done)
    }

    func inPieces(_ id: String, _ request: URLRequest, follow: Bool) {
        start(id, request, follow, nil)
    }

    func cancel(_ id: String) {
        queue.addOperation { self.running.values.first { $0.id == id }?.task.cancel() }
    }

    private func start(_ id: String, _ request: URLRequest, _ follow: Bool,
                       _ whole: ((Result<[String: Any], Error>) -> Void)?) {
        queue.addOperation {
            let task = self.session.dataTask(with: request)
            self.running[task.taskIdentifier] = Running(id, task, follow, whole)
            task.resume()
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        if let one = running[dataTask.taskIdentifier], let reply = response as? HTTPURLResponse {
            one.reply = reply
            if one.whole == nil {
                tell(["id": one.id, "type": "head", "status": reply.statusCode, "headers": Self.headers(of: reply)])
            }
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let one = running[dataTask.taskIdentifier] else { return }
        guard one.whole != nil else {
            tell(["id": one.id, "type": "chunk", "bytes": data.base64EncodedString()])
            return
        }
        one.body.append(data)
        if one.body.count > Self.limit {
            running[dataTask.taskIdentifier] = nil
            one.whole?(.failure(TooLarge()))
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let one = running.removeValue(forKey: task.taskIdentifier) else { return }
        if let error {
            one.whole?(.failure(error))
            if one.whole == nil { tell(["id": one.id, "type": "error", "message": error.localizedDescription]) }
        } else if let whole = one.whole {
            whole(.success([
                "status": one.reply?.statusCode ?? 0,
                "headers": one.reply.map(Self.headers(of:)) ?? [:],
                "body": one.body.base64EncodedString()
            ]))
        } else {
            tell(["id": one.id, "type": "end"])
        }
    }

    /// A redirect that isn't followed is itself the answer, as on Android. One between http and
    /// https is never followed.
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        let isSameKind = request.url?.scheme == response.url?.scheme
        completionHandler(running[task.taskIdentifier]?.follow == true && isSameKind ? request : nil)
    }

    private static func headers(of reply: HTTPURLResponse) -> [String: String] {
        var headers: [String: String] = [:]
        for (name, value) in reply.allHeaderFields {
            headers[String(describing: name).lowercased()] = String(describing: value)
        }
        // The body is already unpacked, so these would describe something else.
        if headers["content-encoding"] != nil {
            headers["content-encoding"] = nil
            headers["content-length"] = nil
        }
        return headers
    }
}
