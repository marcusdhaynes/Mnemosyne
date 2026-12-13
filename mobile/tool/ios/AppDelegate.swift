import Flutter
import Security
import UIKit

/// Somniel Login return deep link (com.somniel.mnemosyne://auth/return).
/// SceneDelegate forwards URL contexts here; AppDelegate forwards the
/// pre-scene open-URL callback. Dart reads the cold-start link via the
/// "mnemosyne/somniel-login" channel and receives later links as "link".
final class SomnielLoginLink {
  static var pending: String?
  static var channel: FlutterMethodChannel?
  static func receive(_ url: URL) {
    guard url.scheme == "com.somniel.mnemosyne", url.host == "auth",
      url.path == "/return"
    else { return }
    pending = url.absoluteString
    channel?.invokeMethod("link", arguments: url.absoluteString)
  }
}

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ app: UIApplication, open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    if url.scheme == "com.somniel.mnemosyne" {
      SomnielLoginLink.receive(url)
      return true
    }
    return super.application(app, open: url, options: options)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let somnielChannel = FlutterMethodChannel(
      name: "mnemosyne/somniel-login",
      binaryMessenger: engineBridge.applicationRegistrar.messenger()
    )
    SomnielLoginLink.channel = somnielChannel
    somnielChannel.setMethodCallHandler { call, result in
      switch call.method {
      case "initialLink":
        result(SomnielLoginLink.pending)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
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
