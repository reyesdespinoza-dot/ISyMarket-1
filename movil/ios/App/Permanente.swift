import UIKit
import Foundation
import CryptoKit
import WebKit

// Pilot. Keeps the storefront published on the permanent link (Netlify page + Cloudflare catalog)
// while the iPhone is locked. Every request is signed with the same enrolled key as EnVivo.
// The private key never crosses the WebView boundary and the server never sees it.
@MainActor final class Permanente {
    private let domain = "isymarket-permanente.danielbaanksyy.workers.dev"
    private var started = false
    private var poller: Timer?
    private var busy = false
    private var collecting = false
    private var host = ""
    private var open = false
    private var identity = ""
    weak var web: WKWebView?

    private struct Failure: Error { let status: Int }

    func handle(_ action: String, _ catalog: String) {
        switch action {
        case "@share": share()
        case "activarAvisos", "quitarAvisos": Task { await self.configureAlerts(action) }
        case "consultar":
            started = true
            Task { await self.run(action) }
        case "publicar":
            guard catalog.utf8.count <= 2_400_000,
                  let menu = try? JSONSerialization.jsonObject(with: Data(catalog.utf8)) as? [String:Any] else {
                report("Revisa el tamaño de las fotos del menú.")
                return
            }
            Task { await self.run(action, menu: menu) }
        case "pausar": Task { await self.run(action) }
        default: return
        }
    }

    // App returned to the foreground: bring in any order the link kept meanwhile.
    func resume() {
        guard started else { return }
        guard open else {
            Task { await self.run("consultar") }
            return
        }
        Task { await self.collect() }
        startPolling()
    }

    func pause() {
        poller?.invalidate()
        poller = nil
    }

    private func alertStatus(_ info: [String:Any], _ message: String = "", finished: Bool = false) {
        let state = info["alerts"] as? [String:Any] ?? [:]
        web?.callAsyncJavaScript("window.avisosEstado?.(state,message,finished)",
            arguments:["state":state,"message":message,"finished":finished],
            in:nil,in:.page,completionHandler:nil)
    }

    private func configureAlerts(_ action: String) async {
        do {
            let info = try await send(["action":action])
            if action == "activarAvisos" {
                guard let code = info["code"] as? String, code.count == 24 else { throw Failure(status:503) }
                UIPasteboard.general.setItems([["public.utf8-plain-text":code]],
                    options:[.localOnly:true,.expirationDate:Date().addingTimeInterval(600)])
                alertStatus(info,"Código copiado por 10 minutos. Pégalo al abrir Avisos.",finished:true)
                if UIApplication.shared.applicationState == .active {
                    await UIApplication.shared.open(URL(string:"https://hornodemiga.netlify.app/avisos/")!)
                }
            } else {
                alertStatus(info,"Avisos desactivados.",finished:true)
            }
        } catch {
            alertStatus([:],"No pudimos configurar los avisos. Revisa la conexión y vuelve a intentar.",finished:true)
        }
    }

    private func share() {
        guard open, let url = URL(string:"https://\(host)/"), let controller = web?.window?.rootViewController else { return }
        let chooser = UIActivityViewController(activityItems:[url],applicationActivities:nil)
        chooser.popoverPresentationController?.sourceView = controller.view
        controller.present(chooser,animated:true)
    }

    private func run(_ action: String, menu: [String:Any]? = nil) async {
        guard !busy else {
            if action != "consultar" { report("Espera a que termine la actualización e inténtalo de nuevo.") }
            return
        }
        busy = true
        do {
            var info = try await send(["action":"consultar"])
            if action == "publicar", let menu {
                info = try await send(["action":"publicar","menu":menu,"rev":info["rev"] ?? 0])
            } else if action == "pausar" {
                info = try await send(["action":"pausar","rev":info["rev"] ?? 0])
            }
            apply(info, published: action == "publicar")
            busy = false
            if open { startPolling() } else { pause() }
            await collect()
        } catch let failure as Failure {
            busy = false
            report(failure.status == 403 ? "Este iPhone no está autorizado para el enlace permanente." :
                   failure.status == 409 ? "La tienda cambió en otro momento. Inténtalo de nuevo." :
                   failure.status == 422 ? "Revisa los nombres, precios y fotos del menú." :
                   "No se pudo guardar la tienda. Inténtalo de nuevo.")
        } catch {
            busy = false
            report("Sin conexión con la tienda. Revisa internet y toca Actualizar en Pedidos.")
        }
    }

    private func apply(_ info: [String:Any], published: Bool = false) {
        alertStatus(info)
        if let value = info["host"] as? String { host = value }
        if let value = info["open"] as? Bool { open = value }
        report("", published: published)
    }

    private func report(_ error: String, published: Bool = false) {
        web?.callAsyncJavaScript("window.tiendaPermanente?.(info)",
            arguments:["info":["host":host,"open":open,"error":error,"identity":error.isEmpty ? "" : identity,"published":published]],
            in:nil,in:.page,completionHandler:nil)
    }

    private func startPolling() {
        guard poller == nil, UIApplication.shared.applicationState == .active else { return }
        poller = Timer.scheduledTimer(withTimeInterval:15,repeats:true) { [weak self] _ in
            Task { @MainActor in await self?.collect() }
        }
    }

    // Acknowledges what this phone already saved (cursor) and imports the next batch.
    private func collect() async {
        guard !collecting, let web else { return }
        collecting = true
        defer { collecting = false }
        guard let cursor = try? await web.evaluateJavaScript("window.cursorPedidos?.()") as? Int else { return }
        guard let info = try? await send(["action":"recibir","cursor":cursor]) else {
            report("Hay pedidos sin comprobar. Revisa internet y toca Actualizar en Pedidos.")
            return
        }
        alertStatus(info)
        if !busy, let value = info["open"] as? Bool, value != open { open = value; report("") }
        guard let orders = info["orders"] as? [[String:Any]] else { return }
        var saved = cursor
        for order in orders {
            guard let seq = order["seq"] as? Int, seq > saved,
                  let data = try? JSONSerialization.data(withJSONObject:order),
                  let text = String(data:data,encoding:.utf8) else { break }
            let number: Int = await withCheckedContinuation { continuation in
                web.callAsyncJavaScript("return window.adoptarPedido?.(text)",
                    arguments:["text":text],in:nil,in:.page) { result in
                    if case .success(let value) = result, let number = value as? Int {
                        continuation.resume(returning:number)
                    } else { continuation.resume(returning:0) }
                }
            }
            guard number == order["number"] as? Int else {
                report("Quedan pedidos en espera. Libera espacio o completa pedidos pendientes y toca Actualizar.")
                break
            }
            saved = seq
        }
    }

    private func send(_ payload: [String:Any]) async throws -> [String:Any] {
        let key = try EnVivo.key()
        let pub = key.publicKey.rawRepresentation
        identity = SHA256.hash(data:pub).prefix(16).map { String(format:"%02x",$0) }.joined()
        let body = try JSONSerialization.data(withJSONObject:payload)
        let date = String(Int(Date().timeIntervalSince1970))
        let nonce = UUID().uuidString
        let digest = SHA256.hash(data:body).map { String(format:"%02x",$0) }.joined()
        let signature = try key.signature(for:Data("ISyMarket/permanente/1\n\(date)\n\(nonce)\n\(digest)".utf8))
        var request = URLRequest(url:URL(string:"https://\(domain)/control")!)
        request.httpMethod = "POST"
        request.httpBody = body
        request.timeoutInterval = 20
        request.setValue("application/json",forHTTPHeaderField:"Content-Type")
        request.setValue(pub.base64EncodedString(),forHTTPHeaderField:"X-Public")
        request.setValue(signature.base64EncodedString(),forHTTPHeaderField:"X-Signature")
        request.setValue(date,forHTTPHeaderField:"X-Date")
        request.setValue(nonce,forHTTPHeaderField:"X-Nonce")
        let (data, response) = try await URLSession.shared.data(for:request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw Failure(status:status) }
        guard let info = try JSONSerialization.jsonObject(with:data) as? [String:Any] else { throw Failure(status:status) }
        return info
    }
}
