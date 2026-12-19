import SwiftUI
import WebKit
import WidgetKit
import UserNotifications
import UniformTypeIdentifiers
import ApplicationServices

@main
struct ToDoListApp: App {
    @StateObject private var aiRadar = AiRadarState.shared
    @Environment(\.openWindow) private var openWindow
    @State private var windowID = UUID()
    @State private var showUpdates = false
    @State private var openTask = ""
    @State private var showFocus = false
    @State private var showAi = false

    var body: some Scene {
        // A unique scene also reuses the board for Dock clicks and widget URLs.
        Window("Planknot", id: "board") {
            BoardWebView(showUpdates: showUpdates, openTask: openTask, showFocus: showFocus, showAi: showAi)
                .ignoresSafeArea()
                .background(WindowBackground())
                .id(windowID)
                .frame(minWidth: 860, minHeight: 640)
                .onOpenURL { url in
                    WidgetCenter.shared.reloadTimelines(ofKind: AppConfig.widgetKind)
                    NotificationCenter.default.post(name: .init("TodoRefreshRuntime"), object: nil)
                    if url.host == "ai" {
                        NotificationCenter.default.post(name: .init("TodoOpenAiPage"), object: nil)
                    } else if url.host != "refresh" {
                        openTask = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "id" })?.value ?? ""
                        showUpdates = url.host == "updates"
                        showFocus = url.host == "focus"
                        showAi = false
                        windowID = UUID()
                    }
                }
                .onAppear {
                    if let iconURL = Bundle.main.url(forResource: "ToDoFinal", withExtension: "icns"),
                       let icon = NSImage(contentsOf: iconURL) {
                        NSApplication.shared.applicationIconImage = icon
                    }
                    UNUserNotificationCenter.current().delegate = InterviewNotifications.shared
                    WidgetCenter.shared.reloadTimelines(ofKind: AppConfig.widgetKind)
                    aiRadar.start()
                }
        }
        .defaultSize(width: 1120, height: 760)
        .windowStyle(.hiddenTitleBar)

        MenuBarExtra {
            AiMenuBarContent(radar: aiRadar) {
                openWindow(id: "board")
                NSApp.activate(ignoringOtherApps: true)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
                    NotificationCenter.default.post(name: .init("TodoOpenAiPage"), object: nil)
                }
            }
        } label: {
            HStack(spacing: 4) {
                Image(systemName: aiRadar.unreadCount > 0 ? "circle.inset.filled" : (aiRadar.runningCount > 0 ? "record.circle" : "circle.dotted"))
                if !aiRadar.menuBarCountText.isEmpty {
                    Text(aiRadar.menuBarCountText)
                        .monospacedDigit()
                }
            }
        }
    }
}

struct AiRadarMenuItem: Identifiable {
    let id: String
    let provider: String
    let providerName: String
    let title: String
    let workspace: String
    let status: String // "unread" | "running"
    let ageLabel: String
    let updatedTs: Double
    let bundleId: String
    let deepLink: String
    let workspacePath: String
    let copyText: String
}

private struct AiMenuBarContent: View {
    @ObservedObject var radar: AiRadarState
    let onOpenHub: () -> Void

    var body: some View {
        let unread = radar.items.filter { $0.status == "unread" }
        let running = radar.items.filter { $0.status == "running" }

        if !radar.quotaSummary.isEmpty {
            Text("Codex \(radar.quotaSummary)")
        }

        if unread.isEmpty && running.isEmpty {
            Text("当前没有待查看或运行中的 AI 会话")
        }

        if !unread.isEmpty {
            Section("待查看 (\(unread.count))") {
                ForEach(unread) { item in
                    Button("[\(item.provider == "antigravity" ? "AGY" : "Codex")] \(item.title)") {
                        radar.openFromMenuBar(item)
                    }
                }
                Button("全部标为已读") {
                    radar.markAllReadFromMenuBar()
                }
            }
        }

        if !running.isEmpty {
            Section("运行中 (\(running.count))") {
                ForEach(running) { item in
                    Button("[\(item.provider == "antigravity" ? "AGY" : "Codex")] \(item.title)") {
                        radar.openFromMenuBar(item)
                    }
                }
            }
        }

        Divider()
        Button(radar.hudVisible ? "隐藏悬浮胶囊" : "显示悬浮胶囊") {
            radar.toggleHud()
        }
        Button(radar.reconciling ? "正在对账与归档…" : "立即对账与归档") {
            radar.triggerReconcile()
        }
        .disabled(radar.reconciling)
        Divider()
        Button("打开 Planknot AI 雷达") {
            onOpenHub()
        }
        Button("立即刷新") {
            radar.scanNow()
        }
    }
}

@MainActor
final class AiRadarState: ObservableObject {
    static let shared = AiRadarState()

    private static let hudPrefKey = "planknot.aiHudVisible.v1"

    @Published var runningCount: Int = 0
    @Published var unreadCount: Int = 0
    @Published var quotaSummary: String = ""
    @Published var items: [AiRadarMenuItem] = []
    @Published var hudVisible: Bool = {
        if UserDefaults.standard.object(forKey: hudPrefKey) == nil { return true }
        return UserDefaults.standard.bool(forKey: hudPrefKey)
    }()
    @Published var reconciling: Bool = false

    weak var activeWebView: WKWebView?
    private var pollTimer: Timer?
    private var scanInFlight = false
    private var started = false
    private var hudController: AiFloatingHudController?

    var menuBarCountText: String {
        if runningCount > 0 && unreadCount > 0 {
            return "\(runningCount) run · \(unreadCount) new"
        }
        if unreadCount > 0 {
            return "\(unreadCount) new"
        }
        if runningCount > 0 {
            return "\(runningCount) run"
        }
        return ""
    }

    var hudStatusText: String {
        if runningCount > 0 && unreadCount > 0 {
            return "\(runningCount) run · \(unreadCount) new"
        }
        if unreadCount > 0 {
            return "\(unreadCount) new"
        }
        if runningCount > 0 {
            return "\(runningCount) run"
        }
        return "idle"
    }

    func start() {
        guard !started else { return }
        started = true
        if hudVisible {
            showHud()
        }
        scanNow()
        pollTimer?.invalidate()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 8.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.scanNow()
            }
        }
    }

    func toggleHud() {
        if hudVisible {
            hideHud()
        } else {
            showHud()
        }
    }

    func showHud() {
        hudVisible = true
        UserDefaults.standard.set(true, forKey: Self.hudPrefKey)
        if hudController == nil {
            hudController = AiFloatingHudController(radar: self)
        }
        hudController?.show()
    }

    func hideHud() {
        hudVisible = false
        UserDefaults.standard.set(false, forKey: Self.hudPrefKey)
        hudController?.hide()
    }

    func scanNow() {
        guard !scanInFlight else { return }
        scanInFlight = true
        let script = AppConfig.radarRoot + "/ai_sessions.py"
        DispatchQueue.global(qos: .userInitiated).async {
            var payload: [String: Any]
            do {
                let process = Process()
                process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
                process.arguments = [script, "--limit", "16"]
                let output = Pipe()
                process.standardOutput = output
                process.standardError = FileHandle.nullDevice
                try process.run()
                let data = output.fileHandleForReading.readDataToEndOfFile()
                process.waitUntilExit()
                payload = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? ["error": "AI 会话扫描返回格式无效。"]
            } catch {
                payload = ["error": "无法扫描本机 AI 会话：" + error.localizedDescription]
            }
            let encoded = (try? JSONSerialization.data(withJSONObject: payload)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            DispatchQueue.main.async {
                self.scanInFlight = false
                if let webView = self.activeWebView {
                    webView.evaluateJavaScript("window.todoAiSessionsReceive?.(\(encoded));")
                } else {
                    self.applyFallbackPayload(payload)
                }
            }
        }
    }

    func applySummary(runningCount: Int, unreadCount: Int, quotaSummary: String, rawItems: [[String: Any]]) {
        self.runningCount = runningCount
        self.unreadCount = unreadCount
        self.quotaSummary = quotaSummary
        self.items = rawItems.compactMap { row in
            guard let id = row["id"] as? String, !id.isEmpty else { return nil }
            return AiRadarMenuItem(
                id: id,
                provider: row["provider"] as? String ?? "",
                providerName: row["providerName"] as? String ?? "",
                title: String((row["title"] as? String ?? "").prefix(44)),
                workspace: row["workspace"] as? String ?? "",
                status: row["status"] as? String ?? "running",
                ageLabel: row["ageLabel"] as? String ?? "",
                updatedTs: row["updatedTs"] as? Double ?? 0,
                bundleId: row["bundleId"] as? String ?? "",
                deepLink: row["deepLink"] as? String ?? "",
                workspacePath: row["workspacePath"] as? String ?? "",
                copyText: row["copyText"] as? String ?? ""
            )
        }
        NSApplication.shared.dockTile.badgeLabel = unreadCount > 0 ? "\(unreadCount)" : nil
    }

    private func applyFallbackPayload(_ payload: [String: Any]) {
        guard let sessions = payload["sessions"] as? [[String: Any]] else { return }
        let running = sessions.filter { ($0["status"] as? String) == "running" }
        self.runningCount = running.count
        if let apps = payload["apps"] as? [[String: Any]],
           let codex = apps.first(where: { ($0["id"] as? String) == "codex" }),
           let quota = codex["quota"] as? [String: Any],
           quota["available"] as? Bool == true {
            self.quotaSummary = quota["summary"] as? String ?? ""
        }
        self.items = running.prefix(8).compactMap { s in
            guard let id = s["id"] as? String else { return nil }
            let launch = s["launch"] as? [String: Any] ?? [:]
            return AiRadarMenuItem(
                id: id,
                provider: s["provider"] as? String ?? "",
                providerName: s["providerName"] as? String ?? "",
                title: String((s["title"] as? String ?? "").prefix(44)),
                workspace: s["workspace"] as? String ?? "",
                status: "running",
                ageLabel: "",
                updatedTs: s["updatedTs"] as? Double ?? 0,
                bundleId: launch["bundleId"] as? String ?? "",
                deepLink: launch["deepLink"] as? String ?? "",
                workspacePath: launch["workspacePath"] as? String ?? "",
                copyText: launch["copyText"] as? String ?? ""
            )
        }
    }

    func openFromMenuBar(_ item: AiRadarMenuItem) {
        AiAppLauncher.open(bundleId: item.bundleId, deepLink: item.deepLink, copyText: item.copyText)
        if item.status == "unread" {
            let idJSON = (try? JSONSerialization.data(withJSONObject: [item.id])).flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
            activeWebView?.evaluateJavaScript("window.todoAiMarkRead?.(\(idJSON)[0], \(item.updatedTs));")
            items.removeAll { $0.id == item.id && $0.status == "unread" }
            unreadCount = max(0, unreadCount - 1)
            NSApplication.shared.dockTile.badgeLabel = unreadCount > 0 ? "\(unreadCount)" : nil
        }
    }

    func markItemRead(_ item: AiRadarMenuItem) {
        let idJSON = (try? JSONSerialization.data(withJSONObject: [item.id])).flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        activeWebView?.evaluateJavaScript("window.todoAiMarkRead?.(\(idJSON)[0], \(item.updatedTs));")
        items.removeAll { $0.id == item.id && $0.status == "unread" }
        unreadCount = max(0, unreadCount - 1)
        NSApplication.shared.dockTile.badgeLabel = unreadCount > 0 ? "\(unreadCount)" : nil
    }

    func markAllReadFromMenuBar() {
        activeWebView?.evaluateJavaScript("window.todoAiMarkAllRead?.();")
        items.removeAll { $0.status == "unread" }
        unreadCount = 0
        NSApplication.shared.dockTile.badgeLabel = nil
    }

    func triggerReconcile() {
        guard !reconciling else { return }
        reconciling = true
        let script = AppConfig.radarRoot + "/auto_reconcile.py"
        let store = AppConfig.storePath
        DispatchQueue.global(qos: .utility).async {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
            process.arguments = [script, "--store", store, "run", "--archive-days", "7"]
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
            try? process.run()
            process.waitUntilExit()
            DispatchQueue.main.async {
                self.reconciling = false
                NotificationCenter.default.post(name: .init("TodoRefreshRuntime"), object: nil)
                WidgetCenter.shared.reloadTimelines(ofKind: AppConfig.widgetKind)
            }
        }
    }
}

@MainActor
private final class AiFloatingHudController {
    private let panel: NSPanel

    init(radar: AiRadarState) {
        let contentView = AiFloatingHudView(radar: radar)
        let hosting = NSHostingView(rootView: contentView)
        hosting.sizingOptions = [.intrinsicContentSize]

        let p = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 258, height: 48),
            styleMask: [.nonactivatingPanel, .borderless, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        p.level = .floating
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        p.isOpaque = false
        p.backgroundColor = .clear
        p.hasShadow = true
        p.alphaValue = 0.86
        p.isMovableByWindowBackground = true
        p.hidesOnDeactivate = false
        p.contentView = hosting

        if let screen = NSScreen.main?.visibleFrame {
            let origin = NSPoint(x: screen.maxX - 274, y: screen.maxY - 90)
            p.setFrameOrigin(origin)
        }
        self.panel = p
    }

    func show() {
        panel.orderFrontRegardless()
    }

    func hide() {
        panel.orderOut(nil)
    }
}

private struct AiFloatingHudView: View {
    @ObservedObject var radar: AiRadarState
    @State private var hoveredId: String?

    var body: some View {
        let visibleItems = Array(radar.items.prefix(4))
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Circle()
                    .fill(radar.unreadCount > 0 ? Color.orange : (radar.runningCount > 0 ? Color.green : Color.secondary.opacity(0.4)))
                    .frame(width: 6, height: 6)
                Text("AI")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.primary)
                Text(radar.hudStatusText)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
                Spacer()
                if radar.unreadCount > 0 {
                    Button {
                        radar.markAllReadFromMenuBar()
                    } label: {
                        Image(systemName: "checkmark.circle")
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .help("全部标为已读")
                }
                Button {
                    radar.hideHud()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .help("隐藏悬浮窗")
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 8)

            if !visibleItems.isEmpty {
                Divider().opacity(0.35)
                VStack(spacing: 1) {
                    ForEach(visibleItems) { item in
                        HStack(spacing: 7) {
                            Circle()
                                .fill(item.status == "running" ? Color.green : Color.orange)
                                .frame(width: 5, height: 5)
                            Button {
                                radar.openFromMenuBar(item)
                            } label: {
                                Text(item.title)
                                    .font(.system(size: 11.5, weight: item.status == "unread" ? .medium : .regular))
                                    .foregroundStyle(.primary)
                                    .lineLimit(1)
                                    .truncationMode(.tail)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .buttonStyle(.plain)
                            .help("[\(item.provider == "antigravity" ? "AGY" : "Codex")] \(item.title)")
                            if item.status == "unread" {
                                Button {
                                    radar.markItemRead(item)
                                } label: {
                                    Image(systemName: "checkmark")
                                        .font(.system(size: 9.5, weight: .semibold))
                                        .foregroundStyle(.secondary)
                                }
                                .buttonStyle(.plain)
                                .help("标为已读")
                            }
                        }
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .background(
                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .fill(hoveredId == item.id ? Color.primary.opacity(0.06) : Color.clear)
                        )
                        .onHover { isOver in
                            hoveredId = isOver ? item.id : (hoveredId == item.id ? nil : hoveredId)
                        }
                    }
                }
                .padding(.horizontal, 4)
                .padding(.vertical, 4)
            }
        }
        .frame(width: 224)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(Color.white.opacity(0.28), lineWidth: 0.7)
        )
    }
}

private enum AiAppLauncher {
    static let allowed: [String: String] = [
        "com.google.antigravity": "/Applications/Antigravity.app",
        "com.openai.codex": "/Applications/ChatGPT.app",
        "com.google.GeminiMacOS": "/Applications/Gemini.app",
    ]

    static func open(bundleId: String, deepLink: String?, copyText: String?, completion: ((Bool, String) -> Void)? = nil) {
        guard let fallbackPath = allowed[bundleId] else {
            completion?(false, "不支持打开该应用。")
            return
        }
        let cleanedQuery = cleanSearchQuery(copyText)
        if !cleanedQuery.isEmpty {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(cleanedQuery, forType: .string)
        }
        if bundleId == "com.openai.codex",
           let rawLink = deepLink,
           rawLink.range(of: "^codex://threads/[A-Za-z0-9_-]{8,64}$", options: .regularExpression) != nil,
           let url = URL(string: rawLink) {
            let ok = NSWorkspace.shared.open(url)
            completion?(ok, ok ? "已直达该 Codex 对话" : "无法打开 Codex 链接")
            return
        }
        let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId)
            ?? (FileManager.default.fileExists(atPath: fallbackPath) ? URL(fileURLWithPath: fallbackPath) : nil)
        guard let targetURL = appURL else {
            completion?(false, "未在本机找到对应应用")
            return
        }
        let config = NSWorkspace.OpenConfiguration()
        config.activates = true
        NSWorkspace.shared.openApplication(at: targetURL, configuration: config) { _, error in
            DispatchQueue.main.async {
                if let error = error {
                    completion?(false, error.localizedDescription)
                    return
                }
                if bundleId == "com.google.antigravity", !cleanedQuery.isEmpty {
                    let trusted = triggerAntigravityConversationJump()
                    let msg = trusted
                        ? "已通过 ⌘K 定位该 Antigravity 对话"
                        : "已切到 Antigravity；在系统设置开启 Planknot 辅助功能权限后可自动直达对话"
                    completion?(true, msg)
                    return
                }
                let msg = !cleanedQuery.isEmpty ? "已切到应用，并复制对话标题" : "已切到应用"
                completion?(true, msg)
            }
        }
    }

    private static func cleanSearchQuery(_ raw: String?) -> String {
        guard let raw else { return "" }
        let singleLine = raw.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "…"))
        return String(singleLine.prefix(32)).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func triggerAntigravityConversationJump() -> Bool {
        if !AXIsProcessTrusted() {
            let opts = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(opts)
            return false
        }
        // Antigravity Conversation Picker on macOS: Cmd+K -> Cmd+V -> Return
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.30) {
            postKey(keyCode: 40, flags: .maskCommand) // K
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.55) {
            postKey(keyCode: 9, flags: .maskCommand) // V
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.85) {
            postKey(keyCode: 36, flags: []) // Return
        }
        return true
    }

    private static func postKey(keyCode: CGKeyCode, flags: CGEventFlags) {
        guard let src = CGEventSource(stateID: .hidSystemState),
              let down = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: true),
              let up = CGEvent(keyboardEventSource: src, virtualKey: keyCode, keyDown: false) else {
            return
        }
        down.flags = flags
        up.flags = flags
        down.post(tap: .cghidEventTap)
        up.post(tap: .cghidEventTap)
    }
}

private final class MovableBackgroundView: NSView {
    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        guard let window = window else { return }
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.styleMask.insert(.fullSizeContentView)
        window.backgroundColor = NSColor(calibratedRed: 0.96, green: 0.957, blue: 0.941, alpha: 1)
        window.isMovableByWindowBackground = true
    }
}

private struct WindowBackground: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { MovableBackgroundView() }
    func updateNSView(_ nsView: NSView, context: Context) {}
}

struct BoardWebView: NSViewRepresentable {
    var showUpdates = false
    var openTask = ""
    var showFocus = false
    var showAi = false
    func makeNSView(context: Context) -> WKWebView {
        let taskJSON = String(data: (try? JSONSerialization.data(withJSONObject: [openTask])) ?? Data("[\"\"]".utf8), encoding: .utf8) ?? "[\"\"]"
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(context.coordinator, name: "todoStore")
        configuration.userContentController.addUserScript(WKUserScript(
            source: "document.addEventListener('DOMContentLoaded', () => { document.getElementById('collapse')?.remove(); \(showUpdates ? "window.todoOpenUpdates?.();" : "") window.todoInitialTask = \(taskJSON)[0]; window.todoOpenInitialTask?.(); \(showFocus ? "setPage(\"focus\");" : "") \(showAi ? "setPage(\"ai\");" : "") });",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        context.coordinator.attach(view)
        let path = URL(fileURLWithPath: AppConfig.boardHTMLPath)
        view.loadFileURL(path, allowingReadAccessTo: path.deletingLastPathComponent())
        return view
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        private let storePath = AppConfig.storePath
        private weak var currentWebView: WKWebView?
        private var refreshObserver: NSObjectProtocol?
        private var aiPageObserver: NSObjectProtocol?
        private var lastRuntimeRead = Date.distantPast
        private let cliPath = AppConfig.cliPath

        func userContentController(_ userContentController: WKUserContentController,
                                   didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame,
                  message.frameInfo.request.url?.isFileURL == true,
                  message.frameInfo.request.url?.path == AppConfig.boardHTMLPath,
                  message.name == "todoStore",
                  let body = message.body as? [String: Any],
                  let action = body["action"] as? String,
                  let webView = message.webView else { return }
            do {
                switch action {
                case "load":
                    refreshRuntime(webView)
                case "loadAiSessions":
                    Task { @MainActor in AiRadarState.shared.scanNow() }
                    return
                case "loadAiSessionDetail":
                    guard let provider = body["provider"] as? String,
                          provider == "codex" || provider == "antigravity",
                          let sessionId = body["sessionId"] as? String,
                          sessionId.range(of: "^[A-Za-z0-9._-]{1,128}$", options: .regularExpression) != nil else {
                        throw StoreError.invalidMessage
                    }
                    runAiSessionDetail(provider: provider, sessionId: sessionId, webView: webView)
                    return
                case "syncAiSummary":
                    let runningCount = body["runningCount"] as? Int ?? 0
                    let unreadCount = body["unreadCount"] as? Int ?? 0
                    let quotaSummary = body["quotaSummary"] as? String ?? ""
                    let items = body["items"] as? [[String: Any]] ?? []
                    Task { @MainActor in
                        AiRadarState.shared.applySummary(runningCount: runningCount, unreadCount: unreadCount, quotaSummary: quotaSummary, rawItems: items)
                    }
                    return
                case "toggleAiHud":
                    Task { @MainActor in AiRadarState.shared.toggleHud() }
                    return
                case "setAiNotifyEnabled":
                    return
                case "openAiApp":
                    guard let bundleId = body["bundleId"] as? String else { throw StoreError.invalidMessage }
                    let copyText = (body["copyText"] as? String).map { String($0.prefix(200)) }
                    let deepLink = (body["deepLink"] as? String).map { String($0.prefix(200)) }
                    let workspacePath = (body["workspacePath"] as? String).map { String($0.prefix(400)) }
                    openAiApp(bundleId: bundleId, deepLink: deepLink, workspacePath: workspacePath, copyText: copyText, webView: webView)
                    return
                case "notifyAiDone":
                    guard let title = body["title"] as? String, !title.isEmpty else { throw StoreError.invalidMessage }
                    let sessionId = String((body["sessionId"] as? String ?? UUID().uuidString).prefix(80))
                    let subtitle = String((body["body"] as? String ?? "").prefix(240))
                    let bundleId = String((body["bundleId"] as? String ?? "").prefix(80))
                    let deepLink = String((body["deepLink"] as? String ?? "").prefix(200))
                    let copyText = String((body["copyText"] as? String ?? "").prefix(200))
                    let isTest = body["isTest"] as? Bool ?? false
                    scheduleAiDoneNotification(sessionId: sessionId, title: String(title.prefix(120)), body: subtitle, bundleId: bundleId, deepLink: deepLink, copyText: copyText, isTest: isTest, webView: webView)
                    return
                case "templateCatalog", "installTemplatePreset", "generateTemplate", "templateStatus":
                    var command: [String]
                    switch action {
                    case "templateCatalog": command = ["catalog"]
                    case "templateStatus":
                        guard let job = body["jobId"] as? String,
                              job.range(of: "^[a-f0-9]{32}$", options: .regularExpression) != nil else { throw StoreError.invalidMessage }
                        command = ["status", "--job", job]
                    default:
                        guard let title = body["title"] as? String, title.count <= 160,
                              let category = body["category"] as? String, category.count <= 24 else { throw StoreError.invalidMessage }
                        command = [action == "generateTemplate" ? "start" : "preset", "--title=" + title, "--category=" + category]
                        if action == "generateTemplate" {
                            guard let request = body["request"] as? String, (4...12000).contains(request.count) else { throw StoreError.invalidMessage }
                            command += ["--request=" + request]
                        } else {
                            guard let preset = body["preset"] as? String, preset.count <= 200 else { throw StoreError.invalidMessage }
                            command += ["--preset=" + preset]
                        }
                    }
                    runTemplateAgent(command, webView: webView)
                    return
                case "focusTimer":
                    guard let endsAt = body["endsAt"] as? Double, endsAt.isFinite,
                          endsAt == 0 || (endsAt > Date().timeIntervalSince1970 && endsAt <= Date().timeIntervalSince1970 + 10801),
                          let label = body["label"] as? String, label.count <= 30 else { throw StoreError.invalidMessage }
                    let taskTitle = String((body["taskTitle"] as? String ?? "").prefix(160))
                    AppServices.shared.focusTimer(endsAt: endsAt, label: label, taskTitle: taskTitle) { message in
                        DispatchQueue.main.async {
                            let json = (try? JSONSerialization.data(withJSONObject: [message])).flatMap { String(data: $0, encoding: .utf8) } ?? "[\"通知状态待核实\"]"
                            webView.evaluateJavaScript("window.todoFocusNotificationResult?.(\(json)[0]);", completionHandler: nil)
                        }
                    }
                    return
                case "searchMail", "bindMail":
                    guard let taskID = body["taskId"] as? String, !taskID.isEmpty, !taskID.hasPrefix("-") else { throw StoreError.invalidMessage }
                    var command = [action == "searchMail" ? "search-mail" : "bind-mail", "--task-id", taskID]
                    if action == "searchMail" {
                        guard let query = body["query"] as? String, (2...300).contains(query.count) else { throw StoreError.invalidMessage }
                        command.append("--query=" + query)
                    } else {
                        guard let threadID = body["threadId"] as? String, threadID.range(of: "^[a-fA-F0-9]{8,32}$", options: .regularExpression) != nil,
                              let expected = body["expectedThread"] as? String else { throw StoreError.invalidMessage }
                        command += ["--thread-id", threadID, "--expected-thread=" + expected]
                    }
                    refreshRuntime(webView, force: true, command: command)
                    return
                case "loadSettings":
                    refreshRuntime(webView, force: true)
                    return
                case "saveReminderSettings":
                    guard let enabled = body["enabled"] as? Bool, let offsets = body["offsets"] as? [Int],
                          offsets == [4320, 30] else { throw StoreError.invalidMessage }
                    if enabled {
                        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
                            DispatchQueue.main.async {
                                if granted { self.refreshRuntime(webView, force: true, command: ["save", "--enabled", "true", "--offsets", "4320,30"]) }
                                else { self.sendRuntimeError("macOS 尚未允许通知。请在系统通知设置中允许 Planknot，然后再开启提醒。", to: webView) }
                            }
                        }
                    } else {
                        refreshRuntime(webView, force: true, command: ["save", "--enabled", "false", "--offsets", "4320,30"])
                    }
                    return
                case "saveTaskReminderSettings":
                    guard let deadlines = body["deadlines"] as? Bool,
                          let routine = body["routine"] as? Bool else { throw StoreError.invalidMessage }
                    let command = ["save", "--deadlines-enabled", String(deadlines), "--routine-enabled", String(routine)]
                    if deadlines || routine {
                        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
                            DispatchQueue.main.async {
                                if granted { self.refreshRuntime(webView, force: true, command: command) }
                                else { self.sendRuntimeError("macOS 尚未允许通知，请在系统设置中允许 Planknot。", to: webView) }
                            }
                        }
                    } else { refreshRuntime(webView, force: true, command: command) }
                    return
                case "setCategories":
                    guard let names = body["categories"] as? [String],
                          !names.isEmpty, names.count <= 60,
                          names.allSatisfy({ $0.count <= 24 }) else { throw StoreError.invalidMessage }
                    try runCLI(["set-categories"] + names)
                case "reauthorizeMail":
                    AppServices.shared.authorize { error in
                        DispatchQueue.main.async {
                            if let error = error { self.sendRuntimeError(error, to: webView) }
                            else { self.refreshRuntime(webView, force: true) }
                        }
                    }
                    refreshRuntime(webView, force: true)
                    return
                case "openNotificationSettings":
                    NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension")!)
                    return
                case "openDataFolder":
                    NSWorkspace.shared.selectFile(storePath, inFileViewerRootedAtPath: "")
                    return
                case "exportBackup":
                    let panel = NSSavePanel()
                    panel.allowedContentTypes = [.json]
                    panel.nameFieldStringValue = "Planknot-" + ISO8601DateFormatter().string(from: Date()).prefix(10) + ".json"
                    panel.begin { result in
                        if result == .OK, let url = panel.url {
                            do { try Data(contentsOf: URL(fileURLWithPath: self.storePath)).write(to: url, options: .atomic) }
                            catch { self.sendRuntimeError("备份导出失败，请检查目标文件夹权限。", to: webView) }
                        }
                    }
                    return
                case "copyPrompt":
                    guard let text = body["text"] as? String else { throw StoreError.invalidMessage }
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(text, forType: .string)
                    webView.evaluateJavaScript("window.todoCopied?.();")
                    return
                case "ackUpdates":
                    guard let ids = body["ids"] as? [String], !ids.isEmpty,
                          ids.allSatisfy({ !$0.isEmpty && !$0.hasPrefix("-") }) else {
                        throw StoreError.invalidMessage
                    }
                    try runCLI(["ack"] + ids)
                    WidgetCenter.shared.reloadTimelines(ofKind: AppConfig.widgetKind)
                case "setCompleted":
                    guard let id = body["id"] as? String,
                          let completed = body["completed"] as? Bool else {
                        throw StoreError.invalidMessage
                    }
                    try runCLI([completed ? "complete" : "reopen", id])
                case "add":
                    guard let task = body["task"] as? [String: Any],
                          let title = task["title"] as? String,
                          !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                        throw StoreError.invalidMessage
                    }
                    var arguments = ["add", "--title", title]
                    append("--category", value: task["category"], to: &arguments)
                    append("--lane", value: task["lane"], to: &arguments)
                    append("--detail", value: task["detail"], to: &arguments)
                    append("--due", value: task["due"], to: &arguments)
                    append("--source", value: task["source"], to: &arguments)
                    appendProjectFields(task, to: &arguments)
                    try runCLI(arguments)
                case "update":
                    guard let id = body["id"] as? String,
                          let task = body["task"] as? [String: Any] else {
                        throw StoreError.invalidMessage
                    }
                    var arguments = ["update", id]
                    append("--title", value: task["title"], to: &arguments)
                    append("--category", value: task["category"], to: &arguments)
                    append("--lane", value: task["lane"], to: &arguments)
                    append("--detail", value: task["detail"], to: &arguments)
                    append("--due", value: task["due"], to: &arguments)
                    append("--source", value: task["source"], to: &arguments)
                    appendProjectFields(task, to: &arguments)
                    try runCLI(arguments)
                case "setArchived":
                    guard let id = body["id"] as? String,
                          let archived = body["archived"] as? Bool else {
                        throw StoreError.invalidMessage
                    }
                    try runCLI([archived ? "archive" : "unarchive", id])
                case "addTimeline":
                    guard let id = body["id"] as? String,
                          let title = body["title"] as? String,
                          !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                        throw StoreError.invalidMessage
                    }
                    if body["milestone"] as? Bool == true {
                        var arguments = ["milestone", id, "--title", title]
                        append("--date", value: body["date"], to: &arguments)
                        try runCLI(arguments)
                    } else {
                        try runCLI(["note", id, "--text", title])
                    }
                case "milestoneDone":
                    guard let id = body["id"] as? String,
                          let title = body["title"] as? String else {
                        throw StoreError.invalidMessage
                    }
                    try runCLI(["milestone-done", id, "--title", title])
                default:
                    throw StoreError.invalidMessage
                }
                sendStore(to: webView)
                if action != "load" { refreshRuntime(webView, force: true) }
            } catch {
                sendError(error.localizedDescription, to: webView)
            }
        }

        func attach(_ webView: WKWebView) {
            currentWebView = webView
            Task { @MainActor in
                AiRadarState.shared.activeWebView = webView
                AiRadarState.shared.start()
            }
            refreshObserver = NotificationCenter.default.addObserver(forName: .init("TodoRefreshRuntime"), object: nil, queue: .main) { [weak self] _ in
                guard let self = self, let view = self.currentWebView else { return }
                self.sendStore(to: view)
                self.refreshRuntime(view, force: true)
            }
            aiPageObserver = NotificationCenter.default.addObserver(forName: .init("TodoOpenAiPage"), object: nil, queue: .main) { [weak self] _ in
                guard let view = self?.currentWebView else { return }
                view.evaluateJavaScript("setPage('ai');", completionHandler: nil)
            }
        }

        deinit {
            if let observer = refreshObserver { NotificationCenter.default.removeObserver(observer) }
            if let observer = aiPageObserver { NotificationCenter.default.removeObserver(observer) }
        }

        private func refreshRuntime(_ view: WKWebView, force: Bool = false, command: [String] = ["status"]) {
            guard force || Date().timeIntervalSince(lastRuntimeRead) >= 30 else { return }
            lastRuntimeRead = Date()
            AppServices.shared.runtime(command) { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let data):
                        if let encoded = String(data: data, encoding: .utf8) { view.evaluateJavaScript("window.todoRuntimeReceive?.(\(encoded));") }
                    case .failure(_): self.sendRuntimeError("无法读取本机连接与提醒状态，请稍后刷新。", to: view)
                    }
                }
            }
        }

        private func sendRuntimeError(_ message: String, to view: WKWebView) {
            let encoded = (try? JSONSerialization.data(withJSONObject: [message])).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
            view.evaluateJavaScript("window.todoRuntimeError?.(\(encoded)[0]);")
        }

        private func append(_ flag: String, value: Any?, to arguments: inout [String]) {
            guard let text = value as? String else { return }
            arguments.append(contentsOf: [flag, text])
        }

        private func appendProjectFields(_ task: [String: Any], to arguments: inout [String]) {
            for (key, flag) in [
                ("kind", "--kind"), ("project", "--project"), ("stage", "--stage"),
                ("boardType", "--board-type"),
                ("contact", "--contact"), ("submittedAt", "--submitted-at"),
                ("reply", "--reply"), ("replyCheckedAt", "--reply-checked-at"),
                ("followUp", "--follow-up"), ("endedAt", "--ended-at"),
                ("endReason", "--end-reason"), ("interviewsJson", "--interviews-json"),
                ("linksJson", "--links-json"), ("valuesJson", "--values-json")
            ] {
                append(flag, value: task[key], to: &arguments)
            }
        }

        private func runAiSessionDetail(provider: String, sessionId: String, webView: WKWebView) {
            let script = AppConfig.radarRoot + "/ai_sessions.py"
            let spec = "\(provider):\(sessionId)"
            DispatchQueue.global(qos: .userInitiated).async { [weak webView] in
                var payload: [String: Any]
                do {
                    let process = Process()
                    process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
                    process.arguments = [script, "--detail", spec]
                    let output = Pipe()
                    process.standardOutput = output
                    process.standardError = FileHandle.nullDevice
                    try process.run()
                    let data = output.fileHandleForReading.readDataToEndOfFile()
                    process.waitUntilExit()
                    payload = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? ["id": sessionId, "provider": provider, "error": "对话详情格式无效。"]
                } catch {
                    payload = ["id": sessionId, "provider": provider, "error": "无法读取对话详情：" + error.localizedDescription]
                }
                let encoded = (try? JSONSerialization.data(withJSONObject: payload)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
                DispatchQueue.main.async {
                    webView?.evaluateJavaScript("window.todoAiDetailReceive?.(\(encoded));")
                }
            }
        }

        private func scheduleAiDoneNotification(sessionId: String, title: String, body: String, bundleId: String, deepLink: String, copyText: String, isTest: Bool, webView: WKWebView) {
            let center = UNUserNotificationCenter.current()
            center.requestAuthorization(options: [.alert, .sound]) { granted, error in
                guard granted else {
                    DispatchQueue.main.async {
                        let msg = "macOS 未允许 Planknot 通知，请在「系统设置 → 通知 → Planknot」中开启"
                        let encoded = (try? JSONSerialization.data(withJSONObject: [msg])).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
                        webView.evaluateJavaScript("window.todoAiNotifyResult?.(false, \(encoded)[0]);")
                    }
                    return
                }
                let content = UNMutableNotificationContent()
                content.title = title
                content.body = body.isEmpty ? "回复已完成，点击查看" : body
                content.sound = .default
                content.userInfo = [
                    "aiBundleId": bundleId,
                    "aiDeepLink": deepLink,
                    "aiCopyText": copyText,
                ]
                let req = UNNotificationRequest(
                    identifier: "ai-done-\(sessionId)-\(Int(Date().timeIntervalSince1970))",
                    content: content,
                    trigger: nil
                )
                center.add(req) { addError in
                    guard isTest || addError != nil else { return }
                    DispatchQueue.main.async {
                        let ok = addError == nil
                        let msg = addError?.localizedDescription ?? "已发送测试通知，若未弹窗请检查系统勿扰/通知设置"
                        let encoded = (try? JSONSerialization.data(withJSONObject: [msg])).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
                        webView.evaluateJavaScript("window.todoAiNotifyResult?.(\(ok ? "true" : "false"), \(encoded)[0]);")
                    }
                }
            }
        }

        private func openAiApp(bundleId: String, deepLink: String?, workspacePath: String?, copyText: String?, webView: WKWebView) {
            AiAppLauncher.open(bundleId: bundleId, deepLink: deepLink, copyText: copyText) { ok, msg in
                let encoded = (try? JSONSerialization.data(withJSONObject: [msg])).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
                webView.evaluateJavaScript("window.todoAiAppOpened?.(\(ok ? "true" : "false"), \(encoded)[0]);")
            }
        }

        private func runTemplateAgent(_ command: [String], webView: WKWebView) {
            let script = AppConfig.radarRoot + "/template_agent.py"
            let store = storePath
            DispatchQueue.global(qos: .userInitiated).async { [weak self, weak webView] in
                var payload: [String: Any]
                do {
                    let process = Process()
                    process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
                    process.arguments = [script, "--store", store] + command
                    let output = Pipe()
                    let errors = Pipe()
                    process.standardOutput = output
                    process.standardError = errors
                    try process.run()
                    let data = output.fileHandleForReading.readDataToEndOfFile()
                    process.waitUntilExit()
                    payload = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? ["error": "模板服务暂时不可用，请重试。"]
                } catch {
                    payload = ["error": "无法启动模板服务：" + error.localizedDescription]
                }
                let encoded = (try? JSONSerialization.data(withJSONObject: payload)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
                DispatchQueue.main.async {
                    guard let self = self, let view = webView else { return }
                    view.evaluateJavaScript("window.todoTemplateReceive?.(\(encoded));")
                    self.sendStore(to: view)
                    WidgetCenter.shared.reloadTimelines(ofKind: AppConfig.widgetKind)
                }
            }
        }

        private func runCLI(_ command: [String]) throws {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
            process.arguments = [cliPath, "--store", storePath, "--by", "Planknot App"] + command
            let output = Pipe()
            process.standardOutput = output
            process.standardError = output
            try process.run()
            let data = output.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            guard process.terminationStatus == 0 else {
                let message = String(data: data, encoding: .utf8) ?? "任务库写入失败"
                throw StoreError.commandFailed(message)
            }
        }

        private func sendStore(to webView: WKWebView) {
            do {
                let process = Process()
                process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
                process.arguments = [cliPath, "--store", storePath, "--by", "Planknot App", "list", "--json"]
                let output = Pipe()
                process.standardOutput = output
                process.standardError = FileHandle.nullDevice
                try process.run()
                let data = output.fileHandleForReading.readDataToEndOfFile()
                process.waitUntilExit()
                guard process.terminationStatus == 0,
                      let json = String(data: data, encoding: .utf8) else {
                    throw StoreError.invalidStore
                }
                webView.evaluateJavaScript("window.todoStoreReceive(\(json));")
            } catch {
                sendError(error.localizedDescription, to: webView)
            }
        }

        private func sendError(_ message: String, to webView: WKWebView) {
            let data = try? JSONSerialization.data(withJSONObject: [message])
            let encoded = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"任务库错误\"]"
            webView.evaluateJavaScript("window.todoStoreError(\(encoded)[0]);")
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if action.navigationType == .linkActivated, let url = action.request.url {
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
            } else {
                decisionHandler(.allow)
            }
        }
    }
}

private enum StoreError: LocalizedError {
    case invalidMessage
    case invalidStore
    case commandFailed(String)

    var errorDescription: String? {
        switch self {
        case .invalidMessage: return "任务更新参数无效"
        case .invalidStore: return "任务库 JSON 无效"
        case .commandFailed(let message): return message
        }
    }
}


// All planning operations run on one queue so edits cannot race a prior schedule.
private final class AppServices {
    static let shared = AppServices()
    private let root = AppConfig.radarRoot
    private let queue = DispatchQueue(label: AppConfig.queueLabel)
    private var authorizationProcess: Process?
    private var lastPlan: Data?

    func focusTimer(endsAt: Double, label: String, taskTitle: String, completion: @escaping (String) -> Void) {
        queue.async {
            let center = UNUserNotificationCenter.current()
            let identifier = "focus.current"
            center.removePendingNotificationRequests(withIdentifiers: [identifier])
            guard endsAt > Date().timeIntervalSince1970 else { completion(""); return }
            let wait = DispatchSemaphore(value: 0)
            var allowed = false
            center.getNotificationSettings { settings in
                allowed = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
                wait.signal()
            }
            guard wait.wait(timeout: .now() + 5) == .success, allowed else {
                completion("计时继续；系统通知未允许，请在设置页打开系统通知设置。"); return
            }
            let content = UNMutableNotificationContent()
            content.title = label == "专注" ? "本轮专注完成" : "休息结束"
            content.body = taskTitle + (label == "专注" ? " · 辛苦了，起身活动一下吧。" : " · 准备好后，开始下一轮专注。")
            content.sound = .default
            content.userInfo = ["focus": true]
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, endsAt - Date().timeIntervalSince1970), repeats: false)
            let added = DispatchSemaphore(value: 0)
            var failed = false
            center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger)) { error in
                failed = error != nil; added.signal()
            }
            if added.wait(timeout: .now() + 5) != .success || failed { completion("计时继续；系统提醒未能排定，请暂停后继续重试。") }
            else { completion("到点会通过系统通知提醒，切换页面或关闭 App 也会继续计时。") }
        }
    }

    func runtime(_ command: [String], completion: @escaping (Result<Data, Error>) -> Void) {
        queue.async {
            do {
                let process = Process(), output = Pipe()
                let mailPython = self.root + "/mail-trigger/.venv/bin/python"
                process.executableURL = URL(fileURLWithPath: FileManager.default.isExecutableFile(atPath: mailPython) ? mailPython : "/usr/bin/python3")
                process.arguments = [self.root + "/app_support.py"] + command
                process.standardOutput = output
                process.standardError = FileHandle.nullDevice
                try process.run()
                let data = output.fileHandleForReading.readDataToEndOfFile()
                process.waitUntilExit()
                guard process.terminationStatus == 0, var value = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw StoreError.invalidStore }
                self.reconcileNotifications(&value)
                completion(.success(try JSONSerialization.data(withJSONObject: value)))
            } catch { completion(.failure(error)) }
        }
    }

    private func reconcileNotifications(_ value: inout [String: Any]) {
        let center = UNUserNotificationCenter.current()
        let settingsWait = DispatchSemaphore(value: 0)
        var permission: UNAuthorizationStatus = .notDetermined
        center.getNotificationSettings { settings in permission = settings.authorizationStatus; settingsWait.signal() }
        guard settingsWait.wait(timeout: .now() + 5) == .success else { value["notificationPermission"] = "unknown"; return }
        let names: [UNAuthorizationStatus: String] = [.authorized: "authorized", .denied: "denied", .notDetermined: "notDetermined", .provisional: "provisional"]
        value["notificationPermission"] = names[permission] ?? "unknown"
        let prefs = value["preferences"] as? [String: Any] ?? [:]
        let allowed = permission == .authorized || permission == .provisional
        let interviews = prefs["interviewReminders"] as? Bool == true ? (value["reminders"] as? [[String: Any]] ?? []) : []
        let deadlines = value["deadlinePlan"] as? [[String: Any]] ?? []
        let routines = value["routinePlan"] as? [[String: Any]] ?? []
        let timed = (interviews + deadlines).sorted { ($0["fireAt"] as? Double ?? 0) < ($1["fireAt"] as? Double ?? 0) }
        let plan = allowed ? routines + Array(timed.prefix(max(0, 60 - routines.count))) : []
        value["reminderOverflow"] = max(0, timed.count + routines.count - 60)
        let signature = try? JSONSerialization.data(withJSONObject: plan, options: .sortedKeys)
        let wait = DispatchSemaphore(value: 0)
        var pending: [UNNotificationRequest] = []
        center.getPendingNotificationRequests { pending = $0; wait.signal() }
        guard wait.wait(timeout: .now() + 5) == .success else { return }
        let own = pending.filter { Self.ownsReminder($0.identifier) }
        let desiredIDs = Set(plan.compactMap { $0["id"] as? String })
        if signature != lastPlan || Set(own.map { $0.identifier }) != desiredIDs {
            center.removePendingNotificationRequests(withIdentifiers: own.map { $0.identifier })
            let group = DispatchGroup()
            let errors = NSLock()
            var failed = false
            for item in plan {
                guard let id = item["id"] as? String else { continue }
                let content = UNMutableNotificationContent()
                content.title = item["title"] as? String ?? "面试提醒"
                content.body = item["body"] as? String ?? ""
                content.sound = .default
                content.userInfo = ["taskId": item["taskId"] as? String ?? ""]
                let trigger: UNNotificationTrigger
                if id.hasPrefix("routine."), let hour = item["hour"] as? Int, let minute = item["minute"] as? Int,
                   let zoneName = item["timezone"] as? String, let zone = TimeZone(identifier: zoneName) {
                    var components = DateComponents()
                    components.calendar = Calendar(identifier: .gregorian)
                    components.timeZone = zone
                    components.hour = hour
                    components.minute = minute
                    trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: true)
                } else if let time = item["fireAt"] as? Double, time > Date().timeIntervalSince1970 {
                    trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, time - Date().timeIntervalSince1970), repeats: false)
                } else { continue }
                group.enter()
                center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger)) { error in
                    if error != nil { errors.lock(); failed = true; errors.unlock() }
                    group.leave()
                }
            }
            let completed = group.wait(timeout: .now() + 5) == .success
            if completed && !failed { lastPlan = signature }
            else { value["notificationWarning"] = "部分提醒未能排入系统，请刷新重试。" }
        }
        let finalWait = DispatchSemaphore(value: 0)
        var final: [UNNotificationRequest] = []
        center.getPendingNotificationRequests { final = $0.filter { Self.ownsReminder($0.identifier) }; finalWait.signal() }
        _ = finalWait.wait(timeout: .now() + 5)
        value["scheduledCount"] = final.filter { $0.identifier.hasPrefix("interview.") }.count
        value["deadlineScheduledCount"] = final.filter { $0.identifier.hasPrefix("deadline.") }.count
        value["routineScheduledCount"] = final.filter { $0.identifier.hasPrefix("routine.") }.count
        value["scheduledReminders"] = final.map { request -> [String: Any] in
            var row: [String: Any] = ["id": request.identifier, "title": request.content.title, "repeats": request.trigger?.repeats ?? false]
            if let next = (request.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate() { row["nextAt"] = ISO8601DateFormatter().string(from: next) }
            return row
        }
    }

    private static func ownsReminder(_ id: String) -> Bool {
        ["interview.", "deadline.", "routine."].contains { id.hasPrefix($0) }
    }

    func authorize(completion: @escaping (String?) -> Void) {
        guard authorizationProcess?.isRunning != true else { completion("授权已在浏览器中进行，请完成该页面。"); return }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: root + "/mail-trigger/.venv/bin/python")
        process.arguments = [root + "/mail-trigger/receiver.py", "authorize", "--open-browser"]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        process.terminationHandler = { completed in
            if completed.terminationStatus == 0 {
                let restart = Process()
                restart.executableURL = URL(fileURLWithPath: "/bin/launchctl")
                restart.arguments = ["kickstart", "-k", "gui/\(getuid())/\(AppConfig.serviceLabel)"]
                do { try restart.run(); restart.waitUntilExit() } catch { completion("授权成功，但后台未能重启，请刷新状态后检查。"); return }
                completion(nil)
            } else { completion("授权未完成或已取消，旧授权保留。请刷新查看状态后重试。"); }
        }
        do { try process.run(); authorizationProcess = process }
        catch { completion("无法启动浏览器授权，请检查本机接收器文件。"); }
    }
}

private final class InterviewNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = InterviewNotifications()
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        if info["focus"] as? Bool == true {
            DispatchQueue.main.async { NSWorkspace.shared.open(URL(string: "todolist://focus")!) }
        } else if let id = info["taskId"] as? String {
            var url = URLComponents(string: "todolist://task")!
            url.queryItems = [URLQueryItem(name: "id", value: id)]
            DispatchQueue.main.async { if let target = url.url { NSWorkspace.shared.open(target) } }
        } else if let bundleId = info["aiBundleId"] as? String, !bundleId.isEmpty {
            let deepLink = info["aiDeepLink"] as? String ?? ""
            let copyText = info["aiCopyText"] as? String ?? ""
            DispatchQueue.main.async {
                AiAppLauncher.open(bundleId: bundleId, deepLink: deepLink, copyText: copyText)
            }
        }
        completionHandler()
    }
}
