import SwiftUI
import Capacitor

// Keep the existing Capacitor web view as the SwiftUI app's root view controller.
public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        CAPBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
