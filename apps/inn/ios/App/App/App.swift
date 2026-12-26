import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    @State private var pageColor = Color("PageColor")

    var body: some Scene {
        WindowGroup {
            // Not `.all`: the keyboard makes the page shorter, so the message box stays in sight.
            CapacitorView(pageColor: $pageColor)
                .ignoresSafeArea(.container)
                .background(pageColor.ignoresSafeArea())
                .onOpenURL { url in
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
