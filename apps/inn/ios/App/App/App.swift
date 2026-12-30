import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    @State private var pageColor = Color("PageColor")

    var body: some Scene {
        WindowGroup {
            // Also under the keyboard: `KeyboardRoom` makes the page shorter, without sliding it.
            CapacitorView(pageColor: $pageColor)
                .ignoresSafeArea()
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
