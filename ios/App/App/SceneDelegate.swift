import UIKit

// SwiftUI still owns the window and URL lifecycle. Capture the notification
// response included in a cold scene launch before the WebView is available.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        if let response = connectionOptions.notificationResponse {
            AppDelegate.recordNotificationOpen(response)
        }
    }
}
