import Capacitor
import SwiftUI
import WebKit

public struct CapacitorView: UIViewControllerRepresentable {
    @Binding var pageColor: Color

    public func makeUIViewController(context: Context) -> UIViewController {
        let page = InnViewController()
        page.onPageColor = { pageColor = Color($0) }
        return KeyboardRoom(page: page)
    }

    public func updateUIViewController(_ page: UIViewController, context: Context) {}
}

/// Ends the page above the keyboard. SwiftUI would do it too, but it slides the whole page in from
/// below, its top bar included. Here the page gets its new height at once and moves its own parts.
final class KeyboardRoom: UIViewController {
    private let page: InnViewController
    private var covered: CGFloat = 0
    private var change = 0

    init(page: InnViewController) {
        self.page = page
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("Made in code only") }

    override var childForStatusBarStyle: UIViewController? { page }
    override var childForStatusBarHidden: UIViewController? { page }

    override func viewDidLoad() {
        super.viewDidLoad()
        addChild(page)
        view.addSubview(page.view)
        page.didMove(toParent: self)
        view.backgroundColor = .clear
        let center = NotificationCenter.default
        // Its own answer to the keyboard is to scroll the whole page.
        for name in [
            UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillHideNotification,
            UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification,
        ] {
            center.removeObserver(page.webView as Any, name: name, object: nil)
        }
        center.addObserver(
            self, selector: #selector(keyboardMoves),
            name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        fit()
    }

    private func fit() {
        var frame = view.bounds
        frame.size.height -= covered
        guard page.view.frame != frame else { return }
        UIView.performWithoutAnimation {
            page.view.frame = frame
            page.view.layoutIfNeeded()
        }
    }

    @objc private func keyboardMoves(_ note: Notification) {
        guard let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect,
            let window = view.window
        else { return }
        let seconds = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        let keyboard = view.convert(window.convert(end, from: window.screen.coordinateSpace), from: window)
        // A small keyboard that floats on an iPad covers a part of the page, and doesn't push it.
        let isDocked = keyboard.maxY >= view.bounds.maxY - 1 && keyboard.width >= view.bounds.width - 1
        let next = isDocked ? max(0, view.bounds.maxY - keyboard.minY) : 0
        guard next != covered || change > 0 else { return }
        change += 1
        let mine = change
        // The page answers with true when it first moves its parts up, over the room that is left.
        page.webView?.evaluateJavaScript("window.__innKeyboard?.(\(next), \(seconds * 1000)) === true") {
            [weak self] answer, _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + (answer as? Bool == true ? seconds : 0)) {
                guard let self, self.change == mine else { return }
                self.covered = next
                self.fit()
            }
        }
    }
}

final class InnViewController: CAPBridgeViewController, UIGestureRecognizerDelegate {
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

        let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(swipeBack))
        edge.edges = .left
        edge.delegate = self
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
                + "To be safe, turn off backup for The Lazy Inn in your iCloud settings. (\(problem))",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }

    /// The page moves itself and decides what "back" closes. It can't follow the finger alone,
    /// because it hears of no touches while it still glides from a scroll.
    @objc private func swipeBack(_ swipe: UIScreenEdgePanGestureRecognizer) {
        guard let webView else { return }
        let phase: String
        switch swipe.state {
        case .began: phase = "start"
        case .changed: phase = "move"
        case .ended: phase = "end"
        case .cancelled, .failed: phase = "cancel"
        default: return
        }
        let distance = swipe.translation(in: webView).x
        let speed = swipe.velocity(in: webView).x / 1000
        webView.evaluateJavaScript("window.__innSwipeBack?.('\(phase)', \(distance), \(speed))")
    }

    /// Scrolling waits until it is clear that the finger isn't going back.
    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldBeRequiredToFailBy otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        otherGestureRecognizer is UIPanGestureRecognizer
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
