import AppKit
import CoreGraphics
import Foundation

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
let args = CommandLine.arguments
guard args.count >= 2 else { fail("Missing action") }
guard CGPreflightPostEventAccess() else {
    fail("GUI runner has not authorized synthetic keyboard input")
}
if args[1] == "preflight" {
    guard CGMainDisplayID() != 0 else { fail("No graphical display") }
    exit(0)
}
guard args.count >= 3, let pid = Int32(args[2]),
      let app = NSRunningApplication(processIdentifier: pid),
      !app.isTerminated else { fail("Application unavailable") }
func activate() {
    for index in 0..<200 {
        if NSWorkspace.shared.frontmostApplication?.processIdentifier == pid { return }
        if index % 10 == 0 { _ = app.activate(options: [.activateIgnoringOtherApps]) }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
    }
    let front = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1
    fail("Application did not become foreground; target=\(pid), actual=\(front), policy=\(app.activationPolicy.rawValue)")
}
func requireForeground() {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
        fail("Unexpected foreground application")
    }
}
func key(_ code: CGKeyCode, flags: CGEventFlags = [], text: String? = nil) {
    requireForeground()
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else {
        fail("Cannot construct keyboard event")
    }
    down.flags = flags
    up.flags = flags
    if let value = text {
        let utf16 = Array(value.utf16)
        utf16.withUnsafeBufferPointer { pointer in
            down.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: pointer.baseAddress)
            up.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: pointer.baseAddress)
        }
    }
    down.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: 0.04)
    up.post(tap: .cghidEventTap)
}
switch args[1] {
case "activate": activate()
case "new": key(45, flags: .maskCommand)
case "type":
    guard args.count == 4, args[3].allSatisfy({ $0.isASCII && ($0.isLetter || $0 == " ") }) else {
        fail("Unexpected fixture text")
    }
    for character in args[3] { key(0, text: String(character)) }
case "submit": key(36)
case "quit":
    requireForeground()
    guard app.terminate() else { fail("Normal quit request rejected") }
default: fail("Unknown action")
}
