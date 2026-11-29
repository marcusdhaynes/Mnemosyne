import AppKit
import CoreGraphics
import ApplicationServices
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
    guard AXIsProcessTrusted() else { fail("GUI runner lacks accessibility authorization") }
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

func attr(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    let result = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return result == .success ? value : nil
}
func stringAttr(_ element: AXUIElement, _ name: String) -> String {
    return attr(element,name) as? String ?? ""
}
func tree() -> [AXUIElement] {
    let root = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(root, 2)
    var queue = [root]
    var result: [AXUIElement] = []
    while !queue.isEmpty && result.count < 1500 {
        let element = queue.removeFirst()
        if result.contains(where: { CFEqual($0,element) }) { continue }
        result.append(element)
        if let children = attr(element,kAXChildrenAttribute) as? [AXUIElement] {
            queue.append(contentsOf: children)
        }
    }
    return result
}
func labels(_ e: AXUIElement) -> [String] {
    return [kAXTitleAttribute,kAXDescriptionAttribute,kAXHelpAttribute,kAXValueAttribute,kAXIdentifierAttribute,"AXLabel","AXPlaceholderValue"].map { stringAttr(e,$0) }
}
func matches(_ e: AXUIElement, _ label: String, _ roles: [String]) -> Bool {
    if !roles.contains(stringAttr(e,kAXRoleAttribute)) { return false }
    if let enabled = attr(e,kAXEnabledAttribute) as? Bool, !enabled { return false }
    return labels(e).contains(label)
}
func locate(_ label: String, _ roles: [String]) -> AXUIElement {
    requireForeground()
    for _ in 0..<30 {
        let found = tree().filter { matches($0,label,roles) }
        if found.count == 1 { return found[0] }
        if found.count > 1 { fail("Ambiguous accessibility control: \(label)") }
        Thread.sleep(forTimeInterval: 0.3)
    }
    fail("No matching accessibility control: \(label)")
}
func click(_ e: AXUIElement) {
    requireForeground()
    if AXUIElementPerformAction(e,kAXPressAction as CFString) == .success { return }
    guard let pos = attr(e,kAXPositionAttribute), let size = attr(e,kAXSizeAttribute),
          CFGetTypeID(pos) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else {
        fail("Accessibility control has no clickable bounds")
    }
    var point = CGPoint.zero
    var extent = CGSize.zero
    guard AXValueGetValue(pos as! AXValue,.cgPoint,&point),
          AXValueGetValue(size as! AXValue,.cgSize,&extent),
          extent.width > 0, extent.height > 0 else { fail("Invalid control bounds") }
    point.x += extent.width/2
    point.y += extent.height/2
    guard let down = CGEvent(mouseEventSource:nil,mouseType:.leftMouseDown,mouseCursorPosition:point,mouseButton:.left),
          let up = CGEvent(mouseEventSource:nil,mouseType:.leftMouseUp,mouseCursorPosition:point,mouseButton:.left) else {
        fail("Cannot construct mouse events")
    }
    down.post(tap:.cghidEventTap)
    Thread.sleep(forTimeInterval:0.08)
    up.post(tap:.cghidEventTap)
}
func editField() -> AXUIElement {
    // The main search box is also editable. Require the exact dialog title
    // and the album hint before allowing any text entry.
    _ = locate("New album",["AXStaticText","AXHeading","AXGroup","AXDialog"])
    return locate("Album name",["AXTextField","AXTextArea"])
}
func enableBridge() {
    requireForeground()
    guard AXIsProcessTrusted() else { fail("Accessibility permission required") }
    let root = AXUIElementCreateApplication(pid)
    let attribute = "AXEnhancedUserInterface" as CFString
    var writable: DarwinBoolean = false
    let status = AXUIElementIsAttributeSettable(root, attribute, &writable)
    guard status == .success && writable.boolValue else {
        fail("Enhanced accessibility attribute unavailable: \(status.rawValue)")
    }
    let result = AXUIElementSetAttributeValue(root,attribute,kCFBooleanTrue)
    guard result == .success else {
        fail("Enhanced accessibility request rejected: \(result.rawValue)")
    }
    for _ in 0..<40 {
        let nodes=tree()
        if nodes.contains(where: {
            let role=stringAttr($0,kAXRoleAttribute)
            return role == "AXTextField" || role == "AXTextArea"
        }) && nodes.contains(where: {
            labels($0).contains("Library tools") || labels($0).contains("New album")
        }) {
            print("Flutter accessibility controls exposed")
            return
        }
        RunLoop.current.run(until:Date(timeIntervalSinceNow:0.25))
    }
    dumpTree()
    fail("Enhanced accessibility requested but Flutter controls unavailable")
}
func dumpTree() {
    for e in tree() {
        print(stringAttr(e,kAXRoleAttribute) + " | " + labels(e).joined(separator:" | "))
    }
}

switch args[1] {
case "activate": activate()
case "enable-bridge": enableBridge()
case "tree": dumpTree()
case "new":
    let direct = tree().filter { matches($0,"New album",["AXButton"]) }
    if direct.count == 1 {
        click(direct[0])
    } else if direct.isEmpty {
        click(locate("Library tools",["AXButton","AXMenuButton","AXPopUpButton"]))
        click(locate("New album",["AXButton","AXMenuItem"]))
    } else { fail("Ambiguous New album buttons") }
    _ = editField()
case "type":
    guard args.count == 4, args[3].allSatisfy({ $0.isASCII && ($0.isLetter || $0 == " ") }) else {
        fail("Unexpected fixture text")
    }
    let field = editField()
    click(field)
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
    for _ in 0..<20 {
        if stringAttr(field,kAXValueAttribute)==args[3] { exit(0) }
        Thread.sleep(forTimeInterval:0.2)
    }
    fail("Album editor did not contain exact typed text")
case "submit":
    click(locate("Create",["AXButton"]))
case "quit":
    requireForeground()
    guard app.terminate() else { fail("Normal quit request rejected") }
default: fail("Unknown action")
}
