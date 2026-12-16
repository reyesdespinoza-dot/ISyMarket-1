import UIKit
import Foundation
import CryptoKit
import Security
import WebKit

// Pilot. Only the signing key of the enrolled iPhone may open a storefront.
// The private key never crosses the WebView boundary.
@MainActor final class EnVivo {
    private let domain = "isymarket-vivo.danielbaanksyy.workers.dev"
    private var socket: URLSessionWebSocketTask?
    private var heartbeat: Timer?
    private var session = UUID()
    private var ready = false
    private var previousIdleSetting: Bool?
    private var menu = ""
    private var address = ""
    private var identity = ""
    weak var web: WKWebView?

    // Shared with Permanente: one enrolled key per iPhone.
    static func key() throws -> Curve25519.Signing.PrivateKey {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "mx.isymarket.vivo",
            kSecAttrAccount as String: "vendedor"
        ]
        var read = query
        read[kSecReturnData as String] = true
        var value: CFTypeRef?
        let status = SecItemCopyMatching(read as CFDictionary, &value)
        if status == errSecSuccess, let bytes = value as? Data {
            return try Curve25519.Signing.PrivateKey(rawRepresentation: bytes)
        }
        guard status == errSecItemNotFound else { throw URLError(.userAuthenticationRequired) }
        let signing = Curve25519.Signing.PrivateKey()
        var write = query
        write[kSecValueData as String] = signing.rawRepresentation
        write[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        guard SecItemAdd(write as CFDictionary,nil) == errSecSuccess else { throw URLError(.cannotCreateFile) }
        return signing
    }

    private func report(_ error: String = "") {
        web?.callAsyncJavaScript("window.enVivo?.(url,error,identity)",
            arguments:["url":ready ? address : "", "error":error,"identity":identity],
            in:nil,in:.page,completionHandler:nil)
    }

    func stop(_ error: String = "", notify: Bool = true) {
        session = UUID()
        heartbeat?.invalidate()
        heartbeat = nil
        socket?.cancel(with:.goingAway,reason:nil)
        socket = nil
        ready = false
        menu = ""
        address = ""
        if let previousIdleSetting { UIApplication.shared.isIdleTimerDisabled = previousIdleSetting }
        previousIdleSetting = nil
        if notify { report(error) }
    }

    func share() {
        guard ready, let url = URL(string:address), let controller = web?.window?.rootViewController else { return }
        let chooser = UIActivityViewController(activityItems:[url],applicationActivities:nil)
        chooser.popoverPresentationController?.sourceView = controller.view
        controller.present(chooser,animated:true)
    }

    func start(slug: String, catalog: String) {
        stop(notify:false)
        let current = session
        guard UIApplication.shared.applicationState == .active,
              slug.range(of:"^[a-z0-9]+(-[a-z0-9]+)*$",options:.regularExpression) != nil,
              (3...40).contains(slug.count), catalog.utf8.count <= 2_500_000 else {
            stop("Revisa el nombre del enlace y el tamaño de las fotos.")
            return
        }
        do {
            let key = try EnVivo.key()
            let pub = key.publicKey.rawRepresentation
            identity = SHA256.hash(data:pub).prefix(16).map { String(format:"%02x",$0) }.joined()
            let timestamp = String(Int(Date().timeIntervalSince1970))
            let nonce = UUID().uuidString
            let text = "ISyMarket/v1\n\(slug)\n\(timestamp)\n\(nonce)"
            let signature = try key.signature(for: Data(text.utf8))
            var request = URLRequest(url:URL(string:"wss://\(domain)/\(slug)/conexion")!)
            request.setValue(pub.base64EncodedString(),forHTTPHeaderField:"X-Public")
            request.setValue(signature.base64EncodedString(),forHTTPHeaderField:"X-Signature")
            request.setValue(timestamp,forHTTPHeaderField:"X-Date")
            request.setValue(nonce,forHTTPHeaderField:"X-Nonce")
            request.timeoutInterval = 12
            let link = URLSession.shared.webSocketTask(with: request)
            socket = link
            link.maximumMessageSize = 4096
            address = "https://\(domain)/\(slug)/"
            menu = catalog
            link.resume()
            Task { [weak self] in
                do {
                    while let self, self.session == current {
                        let event = try await link.receive()
                        guard self.session == current else { return }
                        if case let .string(value) = event { try await self.handle(value,link,current) }
                    }
                } catch {
                    guard let self, self.session == current else { return }
                    self.stop(self.ready ? "Se perdió la conexión. Vuelve a abrir la tienda." : "No se pudo conectar. Revisa internet y la activación del iPhone.")
                }
            }
            DispatchQueue.main.asyncAfter(deadline:.now()+15) { [weak self] in
                guard let self, self.session == current, !self.ready else { return }
                self.stop("Se agotó el tiempo de conexión. Inténtalo de nuevo.")
            }
        } catch { stop("Desbloquea tu iPhone y vuelve a intentarlo.") }
    }

    private func handle(_ text: String, _ link: URLSessionWebSocketTask, _ current: UUID) async throws {
        guard let packet = try JSONSerialization.jsonObject(with:Data(text.utf8)) as? [String:String] else { return }
        if packet["type"] == "ready", !ready {
            ready = true
            previousIdleSetting = UIApplication.shared.isIdleTimerDisabled
            UIApplication.shared.isIdleTimerDisabled = true
            report()
            heartbeat = Timer.scheduledTimer(withTimeInterval:30,repeats:true) { [weak self] _ in
                Task { @MainActor in
                    guard let self, self.session == current else { return }
                    link.sendPing { [weak self] error in
                        Task { @MainActor [weak self] in
                            if error != nil, let self, self.session == current { self.stop("Vuelve a conectar la tienda.") }
                        }
                    }
                }
            }
            return
        }
        guard ready, let id = packet["id"], UUID(uuidString:id) != nil else { return }
        if packet["type"] == "menu" {
            try await link.send(.string(id+"\n"+menu))
        } else if packet["type"] == "order", let body = packet["body"], body.utf8.count <= 1024, let web {
            let number: Int = await withCheckedContinuation { continuation in
                web.callAsyncJavaScript("return window.recibirPedido?.(body)",
                    arguments:["body":body],in:nil,in:.page) { result in
                    if case .success(let value) = result, let number = value as? Int {
                        continuation.resume(returning:number)
                    } else { continuation.resume(returning:0) }
                }
            }
            guard current == session else { return }
            try await link.send(.string(id+"\n"+String(number)))
        }
    }
}
