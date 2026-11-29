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
case "new":
    // Flutter HardwareKeyboard tracks actual modifier transitions, not just
    // the flags on an unrelated key event. Post Command down and up explicitly.
    requireForeground()
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: 55, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: 55, keyDown: false) else {
        fail("Cannot construct Command key events")
    }
    down.flags = .maskCommand
    up.flags = []
    down.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: 0.12)
    key(45, flags: .maskCommand)
    Thread.sleep(forTimeInterval: 0.12)
    up.post(tap: .cghidEventTap)
case "type":
    guard args.count == 4, args[3].allSatisfy({ $0.isASCII && ($0.isLetter || $0 == " ") }) else {
        fail("Unexpected fixture text")
    }
    // Use actual US ANSI letter key codes for the lowercase fixture; no
    // Unicode event with an unrelated physical key identity.
    let codes: [Character: CGKeyCode] = [
        "a":0,"s":1,"d":2,"f":3,"h":4,"g":5,"z":6,"x":7,"c":8,"v":9,
        "b":11,"q":12,"w":13,"e":14,"r":15,"y":16,"t":17,"o":31,"u":32,
        "i":34,"p":35,"l":37,"j":38,"k":40,"n":45,"m":46," ":49
    ]
    for character in args[3] {
        guard let code = codes[character] else { fail("Unsupported fixture character") }
        key(code)
        Thread.sleep(forTimeInterval: 0.04)
    }
case "submit": key(36)
case "quit":
    requireForeground()
    guard app.terminate() else { fail("Normal quit request rejected") }
default: fail("Unknown action")
}
