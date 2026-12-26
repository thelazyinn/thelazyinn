import Capacitor
import SwiftUI
import WebKit

public struct CapacitorView: UIViewControllerRepresentable {
    @Binding var pageColor: Color

    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        let page = InnViewController()
        page.onPageColor = { pageColor = Color($0) }
        return page
    }

    public func updateUIViewController(_ page: CAPBridgeViewController, context: Context) {}
}

final class InnViewController: CAPBridgeViewController {
    var onPageColor: ((UIColor) -> Void)?
    private var themeColor: NSKeyValueObservation?
    private var backupProblem: String?

    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        InnWebView(frame: frame, configuration: configuration)
    }

    override func capacitorDidLoad() {
        keepOutOfBackups()
        bridge?.registerPluginInstance(InnRequestPlugin())
        bridge?.registerPluginInstance(InnReplyPlugin())
        guard let webView else { return }

        let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(goBack))
        edge.edges = .left
        webView.addGestureRecognizer(edge)

        // What shows behind the keyboard's round corners and while the app turns.
        themeColor = webView.observe(\.themeColor, options: [.initial, .new]) { [weak self] webView, _ in
            guard let color = webView.themeColor else { return }
            webView.backgroundColor = color
            webView.scrollView.backgroundColor = color
            DispatchQueue.main.async { self?.onPageColor?(color) }
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard let problem = backupProblem else { return }
        backupProblem = nil
        let alert = UIAlertController(
            title: "Your stories may be copied to iCloud",
            message: "iPhone did not let the app keep its stories and keys out of backups. "
                + "To be safe, turn off backup for The LazyInn in your iCloud settings. (\(problem))",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }

    /// The page decides what "back" closes, as it does for Android's back gesture.
    @objc private func goBack(_ swipe: UIScreenEdgePanGestureRecognizer) {
        guard swipe.state == .ended, let webView else { return }
        let isFar = swipe.translation(in: webView).x > webView.bounds.width / 4
        guard isFar || swipe.velocity(in: webView).x > 500 else { return }
        webView.evaluateJavaScript("window.__innHandleBack?.()")
    }

    /// Stories, pictures and keys never leave the phone through iCloud or a computer's backup.
    private func keepOutOfBackups() {
        let files = FileManager.default
        guard let library = files.urls(for: .libraryDirectory, in: .userDomainMask).first else { return }
        for name in ["CapacitorDatabase", "NoCloud"] {
            var folder = library.appendingPathComponent(name, isDirectory: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            do {
                try files.createDirectory(at: folder, withIntermediateDirectories: true)
                try folder.setResourceValues(values)
            } catch {
                backupProblem = error.localizedDescription
            }
        }
    }
}

/// Without the bar of arrows that iOS puts above the keyboard for web forms.
private final class InnWebView: WKWebView {
    override var inputAccessoryView: UIView? { nil }
}
