import BackgroundTasks
import Capacitor
import UIKit

/// Keeps the app going while a reply is being written after the person has left it. The counterpart
/// of Android's foreground service.
///
/// Every iPhone gives an app about half a minute. From iOS 26 a task the person started may go on
/// for longer, and iOS shows it with a progress bar and a stop button. If iOS refuses that, the
/// half minute still counts.
@objc(InnReplyPlugin)
public class InnReplyPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "InnReplyPlugin"
    public let jsName = "InnReply"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "begin", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise)
    ]

    private var short = UIBackgroundTaskIdentifier.invalid
    private var long: BGTask?
    private var isWriting = false
    private var progress: Timer?
    private var isRegistered = false
    private var ending: DispatchWorkItem?
    /// Built from the real id, because tools that install the app by hand add to it.
    private let taskId = (Bundle.main.bundleIdentifier ?? "app.thelazyinn") + ".reply"

    @objc func begin(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.ending?.cancel()
            self.ending = nil
            self.isWriting = true
            self.beginShort()
            if #available(iOS 26.0, *) { self.askForLong() }
            call.resolve()
        }
    }

    @objc func end(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            // The notification comes after this, and in a group perhaps the next reply, which could
            // not ask for a long task again from the background.
            let ending = DispatchWorkItem { [weak self] in self?.finish() }
            self.ending?.cancel()
            self.ending = ending
            DispatchQueue.main.asyncAfter(deadline: .now() + 8, execute: ending)
            call.resolve()
        }
    }

    private func finish() {
        ending = nil
        isWriting = false
        endLong()
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: taskId)
        endShort()
    }

    private func beginShort() {
        guard short == .invalid else { return }
        short = UIApplication.shared.beginBackgroundTask(withName: "reply") { [weak self] in
            self?.endShort()
        }
    }

    private func endShort() {
        guard short != .invalid else { return }
        UIApplication.shared.endBackgroundTask(short)
        short = .invalid
    }

    private func endLong() {
        progress?.invalidate()
        progress = nil
        long?.setTaskCompleted(success: true)
        long = nil
    }

    @available(iOS 26.0, *)
    private func askForLong() {
        if !isRegistered {
            isRegistered = BGTaskScheduler.shared.register(forTaskWithIdentifier: taskId, using: .main) { [weak self] task in
                guard let task = task as? BGContinuedProcessingTask else { return }
                self?.run(task)
            }
        }
        guard isRegistered, long == nil else { return }
        let request = BGContinuedProcessingTaskRequest(
            identifier: taskId, title: "The Lazy Inn", subtitle: "Writing a reply")
        request.strategy = .fail
        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            CAPLog.print("iOS gave no extra time for this reply: \(error.localizedDescription)")
        }
    }

    @available(iOS 26.0, *)
    private func run(_ task: BGContinuedProcessingTask) {
        guard isWriting else {
            task.setTaskCompleted(success: true)
            return
        }
        long = task
        task.expirationHandler = { [weak self] in
            DispatchQueue.main.async { self?.endLong() }
        }
        // iOS ends a task whose progress stands still. How long a reply will be is not known, so
        // the bar gets slower and never reaches the end by itself.
        task.progress.totalUnitCount = 10_000
        progress = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
            let left = task.progress.totalUnitCount - task.progress.completedUnitCount
            task.progress.completedUnitCount += max(left / 60, left > 1 ? 1 : 0)
        }
    }
}
