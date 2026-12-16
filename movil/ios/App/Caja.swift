import UIKit
import WebKit
import Speech
import AVFoundation

@main
final class ISyMarketApp: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let app = UIWindow(frame: UIScreen.main.bounds)
        app.rootViewController = Caja()
        window = app
        app.makeKeyAndVisible()
        return true
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey:Any] = [:]) -> Bool {
        guard url.absoluteString == "isymarket-caja://pedidos" else { return false }
        (window?.rootViewController as? Caja)?.showOrders()
        return true
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        (window?.rootViewController as? Caja)?.cancel()
        (window?.rootViewController as? Caja)?.tienda.stop()
        (window?.rootViewController as? Caja)?.vivo.stop()
        (window?.rootViewController as? Caja)?.permanente.pause()
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        (window?.rootViewController as? Caja)?.permanente.resume()
    }
}

final class Caja: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
    let cuenta = Cuenta()
    let tienda = Tienda()
    let vivo = EnVivo()
    let permanente = Permanente()
    private var web: WKWebView!
    private var page: URL!
    private var ordersPending = false
    func showOrders() {
        guard let web, !web.isLoading else { ordersPending = true; return }
        ordersPending = false
        web.evaluateJavaScript("window.abrirPedidos?.()")
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if ordersPending { showOrders() }
    }
    private let engine = AVAudioEngine()
    private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "es-MX"))
    private var task: SFSpeechRecognitionTask?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var installed = false
    private var session: String?
    private var started = false
    private var deadline: DispatchWorkItem?

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name: "voz")
        config.userContentController.add(self, name: "tienda")
        config.userContentController.add(self, name: "vivo")
        config.userContentController.add(self, name: "permanente")
        config.userContentController.add(self, name: "cuenta")
        config.userContentController.add(self, name: "respaldo")
        let bridge = """
        window.CajaIOS = Object.freeze({
          cuenta: \(cuenta.enabled ? "action => webkit.messageHandlers.cuenta.postMessage(action)" : "null"),
          respaldo: \(cuenta.supportsBackup ? "(action,shop) => webkit.messageHandlers.respaldo.postMessage({action,shop})" : "null"),
          nfc: () => "preview",
          vivo: (slug,menu) => webkit.messageHandlers.vivo.postMessage({slug,menu}),
          avisos: action => webkit.messageHandlers.permanente.postMessage({action,menu:""}),
          permanente: (action,menu) => webkit.messageHandlers.permanente.postMessage({action,menu}),
          tienda: menu => webkit.messageHandlers.tienda.postMessage(menu),
          listen: id => webkit.messageHandlers.voz.postMessage({id,action:"listen"}),
          cancel: () => webkit.messageHandlers.voz.postMessage({action:"cancel"})
        });
        """
        config.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: view.bounds, configuration: config)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.navigationDelegate = self
        tienda.web = web
        vivo.web = web
        permanente.web = web
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.isOpaque = false
        web.backgroundColor = .clear
        view.backgroundColor = UIColor(red: 7/255, green: 62/255, blue: 53/255, alpha: 1)
        view.addSubview(web)
        guard let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "Caja") else { return }
        page = url
        web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.standardizedFileURL == page.standardizedFileURL ? .allow : .cancel)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, web.url?.standardizedFileURL == page.standardizedFileURL else { return }
        if message.name == "respaldo", let values = message.body as? [String:String],
           let action = values["action"], let shop = values["shop"] {
            cuenta.sync(action, shop, from: self, web: web)
            return
        }
        if message.name == "cuenta", let action = message.body as? String {
            cuenta.handle(action, from: self, web: web)
            return
        }
        if message.name == "vivo", let values = message.body as? [String:String],
           let slug = values["slug"], let menu = values["menu"] {
            if slug == "@share" { vivo.share() }
            else if slug.isEmpty { vivo.stop() }
            else { tienda.stop(); vivo.start(slug:slug,catalog:menu) }
            return
        }
        if message.name == "permanente", let values = message.body as? [String:String],
           let action = values["action"], let menu = values["menu"] {
            permanente.handle(action, menu)
            return
        }
        if message.name == "tienda", let menu = message.body as? String {
            if menu.isEmpty { tienda.stop() } else { vivo.stop(); tienda.start(menu) }
            return
        }
        guard message.name == "voz",
              let values = message.body as? [String:String] else { return }
        cancel()
        guard values["action"] == "listen", let id = values["id"], Int(id) != nil else { return }
        session = id
        SFSpeechRecognizer.requestAuthorization { [weak self] permission in
            DispatchQueue.main.async {
                guard let self, self.session == id else { return }
                guard permission == .authorized else { self.finish(id, "", "error"); return }
                AVAudioSession.sharedInstance().requestRecordPermission { [weak self] ok in
                    DispatchQueue.main.async {
                        guard let self, self.session == id else { return }
                        if ok { self.listen(id) } else { self.finish(id, "", "error") }
                    }
                }
            }
        }
    }

    private func listen(_ id: String) {
        guard let recognizer, recognizer.isAvailable else { finish(id, "", "error"); return }
        do {
            let audio = AVAudioSession.sharedInstance()
            try audio.setCategory(.record, mode: .measurement)
            try audio.setActive(true)
            started = true
            let r = SFSpeechAudioBufferRecognitionRequest()
            request = r
            r.shouldReportPartialResults = true
            r.taskHint = .dictation
            r.contextualStrings = ["Cóbrale", "cafés", "concha", "cuernito", "rol de canela", "pan de masa madre", "galleta"]
            if recognizer.supportsOnDeviceRecognition { r.requiresOnDeviceRecognition = true }
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.channelCount > 0, format.sampleRate > 0 else { finish(id, "", "error"); return }
            input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in r.append(buffer) }
            installed = true
            task = recognizer.recognitionTask(with: r) { [weak self] result, error in
                DispatchQueue.main.async {
                    guard let self, self.session == id else { return }
                    if let result {
                        let text = result.bestTranscription.formattedString
                        self.finish(id, text, result.isFinal ? "final" : "partial")
                    }
                    if error != nil && self.session == id { self.finish(id, "", "error") }
                }
            }
            engine.prepare()
            try engine.start()
            let stop = DispatchWorkItem { [weak self] in self?.finish(id, "", "final") }
            deadline = stop
            DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: stop)
        } catch { finish(id, "", "error") }
    }

    private func finish(_ id: String, _ text: String, _ stage: String) {
        guard session == id else { return }
        web.callAsyncJavaScript("window.dictado?.(id, text, stage)",
            arguments: ["id":id, "text":text, "stage":stage], in: nil, in: .page, completionHandler: nil)
        if stage != "partial" { cancel() }
    }

    func cancel() {
        session = nil
        deadline?.cancel()
        deadline = nil
        if installed {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
            installed = false
        }
        request?.endAudio()
        request = nil
        task?.cancel()
        task = nil
        if started {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            started = false
        }
    }
}
