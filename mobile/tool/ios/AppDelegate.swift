import Flutter
import Security
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let channel = FlutterMethodChannel(
      name: "mnemosyne/owner-drive",
      binaryMessenger: engineBridge.applicationRegistrar.messenger()
    )
    channel.setMethodCallHandler { call, result in
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.somniel.mnemosyne.owner-drive.v1",
        kSecAttrAccount as String: "owner-device",
        kSecAttrSynchronizable as String: false
      ]
      let error = FlutterError(
        code: "DRIVE_DEVICE_AUTH",
        message: "Could not access this device’s protected Drive authorization.",
        details: nil
      )
      func validCode(_ code: String) -> Bool {
        return code.utf8.count >= 43 && code.utf8.count <= 128 && code.utf8.allSatisfy {
          (65...90).contains($0) || (97...122).contains($0) ||
          (48...57).contains($0) || $0 == 45 || $0 == 95
        }
      }
      switch call.method {
      case "read":
        var readQuery = query
        readQuery[kSecReturnData as String] = true
        readQuery[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(readQuery as CFDictionary, &item)
        if status == errSecItemNotFound {
          result(nil)
        } else if status == errSecSuccess, let data = item as? Data,
          let code = String(data: data, encoding: .utf8), validCode(code) {
          result(code)
        } else {
          result(error)
        }
      case "save":
        guard let code = call.arguments as? String, validCode(code) else {
          result(error)
          return
        }
        let attributes: [String: Any] = [
          kSecValueData as String: Data(code.utf8),
          kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        var record = query
        for (key, value) in attributes { record[key] = value }
        var status = SecItemAdd(record as CFDictionary, nil)
        if status == errSecDuplicateItem {
          status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        }
        if status == errSecSuccess { result(nil) } else { result(error) }
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }
}
