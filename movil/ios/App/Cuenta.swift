import UIKit
import WebKit
import Security

// Never follow a redirect carrying device credentials. Internet mode uses
// URLSession's standard certificate validation, LAN mode a dedicated pin.
class DirectOnly: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private final class LocalTrust: DirectOnly, @unchecked Sendable {
    let ip: String
    let pin: Data
    init(_ ip: String, _ pin: Data) { self.ip = ip; self.pin = pin }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              space.host == ip, space.port == 18868,
              let trust = space.serverTrust,
              let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
              SecCertificateCopyData(leaf) as Data == pin,
              SecTrustSetAnchorCertificates(trust, [leaf] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
              SecTrustEvaluateWithError(trust, nil)
        else { completionHandler(.cancelAuthenticationChallenge, nil); return }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }


}

@MainActor final class Cuenta {
    private struct Config: Decodable { let ip: String; let cert: Data }
    private static let central = "https://isymarket-cuentas-practica.danielbaanksyy.workers.dev"
    private var cloud: Bool { config == nil }
    private var origin: String { config.map { "https://\($0.ip):18868" } ?? Self.central }
    private struct Profile: Decodable { let id: String; let name: String; let email: String }
    private struct Reply: Decodable { let user: Profile; let token: String? }
    private let config: Config?
    private let backup = Respaldo()
    var supportsBackup: Bool { enabled && cloud }
    func sync(_ action: String, _ shop: String, from vc: UIViewController, web: WKWebView) {
        guard supportsBackup, !busy, let raw = try? token() else { return }
        backup.handle(action, shop, raw: raw, from: vc, web: web)
    }
    private var busy = false
    private var reading: Task<Void, Never>?
    private(set) var enabled = false

    init() {
        if let url = Bundle.main.url(forResource: "Cuenta", withExtension: "plist"),
           let data = try? Data(contentsOf: url) {
            config = try? PropertyListDecoder().decode(Config.self, from: data)
            enabled = config != nil
        } else {
            config = nil
            enabled = Bundle.main.url(forResource: "CuentaCentral", withExtension: "txt")
                .flatMap { try? String(contentsOf: $0, encoding: .utf8) } == Self.central
        }
    }

    private var key: [String:Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: cloud ? "mx.isymarket.identidad.central.practica" : "mx.isymarket.identidad.practica",
         kSecAttrAccount as String: "iphone"]
    }

    private func token() throws -> String? {
        var query = key
        query[kSecReturnData as String] = true
        var value: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &value)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = value as? Data, let raw = String(data:data, encoding:.utf8)
        else { throw URLError(.userAuthenticationRequired) }
        return raw
    }

    private func forget() throws {
        let status = SecItemDelete(key as CFDictionary)
        if status != errSecSuccess && status != errSecItemNotFound { throw URLError(.userAuthenticationRequired) }
        backup.detach()
    }

    func handle(_ action: String, from vc: UIViewController, web: WKWebView) {
        guard enabled, (!busy || (action == "logout" && reading != nil)), ["pair", "me", "logout"].contains(action) else { return }
        if action == "me" { run(action, web: web); return }
        guard vc.presentedViewController == nil else { return }
        let pair = action == "pair"
        let instruction = cloud ?
            "Abre tu cuenta web, toca Vincular mi iPhone y vuelve aquí con los 8 dígitos. Usa solo tu propio código." :
            "Conéctate al mismo Wi-Fi. En la cuenta web, toca Vincular mi iPhone. Escribe aquí los 8 dígitos de tu propia cuenta."
        let alert = UIAlertController(title: pair ? "Vincular con la web" : "¿Cerrar sesión?",
            message: pair ? instruction :
            "Volverás al perfil local. Se conservan la tienda, los pedidos y los avisos.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title:"Cancelar", style:.cancel))
        let confirm = UIAlertAction(title:pair ? "Vincular" : "Cerrar sesión", style:pair ? .default : .destructive) { [weak alert] _ in
            if action == "logout", let read = self.reading {
                read.cancel()
                Task {
                    await read.value
                    self.run(action, web: web)
                }
            } else {
                self.run(action, code: alert?.textFields?.first?.text ?? "", web: web)
            }
        }
        if pair {
            confirm.isEnabled = false
            alert.addTextField { [confirm] field in
                field.placeholder = "Código de 8 dígitos"
                field.keyboardType = .numberPad
                field.isSecureTextEntry = true
                field.addAction(UIAction { [weak field, weak confirm] _ in
                    confirm?.isEnabled = (field?.text ?? "").range(of: "^[0-9]{8}$", options:.regularExpression) != nil
                }, for:.editingChanged)
            }
        }
        if pair && cloud, let url = URL(string: Self.central) {
            alert.addAction(UIAlertAction(title: "Abrir cuenta web", style: .default) { _ in
                UIApplication.shared.open(url)
            })
        }
        alert.addAction(confirm)
        vc.present(alert, animated:true)
    }

    private func run(_ action: String, code: String = "", web: WKWebView) {
        guard enabled, !busy else { return }
        busy = true
        func report(_ active: Bool, _ note: String = "", _ user: Profile? = nil) {
            let info: Any = user.map { ["name":$0.name, "email":$0.email] as Any } ?? NSNull()
            web.callAsyncJavaScript("window.cuentaEstado?.(user,active,note)",
                arguments:["user":info, "active":active, "note":note], in:nil, in:.page, completionHandler:nil)
        }
        let work = Task { @MainActor in
            defer { busy = false; reading = nil }
            var linked = false
            do {
                let raw: String?
                do { raw = try token() }
                catch {
                    report(true, "No se pudo leer el llavero. Desbloquea el iPhone y toca tu perfil.")
                    return
                }
                linked = raw != nil
                if !linked && action != "pair" { report(false); return }
                if linked && action == "pair" { report(true, "Actualiza tu cuenta antes de vincular otra."); return }
                if action == "logout" {
                    do { try forget(); linked = false }
                    catch { report(true, "No se pudo quitar la sesión del llavero. Intenta cerrar sesión de nuevo."); return }
                }
                report(linked, "Conectando…")
                let settings = URLSessionConfiguration.ephemeral
                settings.httpCookieStorage = nil
                settings.urlCredentialStorage = nil
                settings.urlCache = nil
                settings.timeoutIntervalForResource = 25
                let delegate: DirectOnly = config.map { LocalTrust($0.ip, $0.cert) as DirectOnly } ?? DirectOnly()
                let session = URLSession(configuration: settings, delegate: delegate, delegateQueue:nil)
                defer { session.finishTasksAndInvalidate() }
                guard let url = URL(string:origin + "/" + action) else { throw URLError(.badURL) }
                var req = URLRequest(url:url, timeoutInterval:20)
                req.httpMethod = "POST"
                req.setValue("application/json", forHTTPHeaderField:"Content-Type")
                if let raw { req.setValue("Bearer " + raw, forHTTPHeaderField:"Authorization") }
                req.httpBody = try JSONEncoder().encode(action == "pair" ? ["code":code] : [:])
                let data = try await RedCuenta.solicitar(action, reintentando: {
                    report(true, "La conexión está lenta. Volviendo a consultar el perfil…")
                    try await Task.sleep(nanoseconds: 800_000_000)
                }) {
                    let (body, response) = try await session.data(for:req)
                    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                    guard status == 200 else { throw RedCuenta.HTTP(status:status) }
                    return body
                }
                try Task.checkCancellation()
                if action == "logout" { report(false, "Sesión cerrada en este iPhone."); return }
                let result = try JSONDecoder().decode(Reply.self, from:data)
                if action == "pair" {
                    guard let issued = result.token else { throw URLError(.badServerResponse) }
                    var write = key
                    write[kSecValueData as String] = Data(issued.utf8)
                    write[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
                    guard SecItemAdd(write as CFDictionary,nil) == errSecSuccess else {
                        report(false, "No se guardó la sesión. Cierra todas las sesiones desde la web."); return
                    }
                }
                report(true, "", result.user)
                if supportsBackup {
                    backup.bind(result.user.id, email:result.user.email, origin:origin, web:web)
                }
            } catch {
                if Task.isCancelled { return }
                let unauthorized = (error as? RedCuenta.HTTP)?.status == 401
                if action == "logout" && !linked {
                    report(false, unauthorized ? "Sesión cerrada." :
                        "Sesión quitada del iPhone. Para revocarla, cierra todas las sesiones desde la web.")
                    return
                }
                if action == "me" && unauthorized {
                    do { try forget(); linked = false }
                    catch { report(true, "Sesión vencida. Desbloquea el iPhone y vuelve a cerrar sesión."); return }
                }
                report(linked, RedCuenta.mensaje(error, accion: action, nube: cloud))
            }
        }
        if action == "me" { reading = work }
    }
}
