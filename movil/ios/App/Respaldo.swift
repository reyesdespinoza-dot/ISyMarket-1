import UIKit
import WebKit
import CryptoKit

// The private copy has a single writer. Its signature cannot authorize publication.
@MainActor final class Respaldo {
    private var account = ""
    private var email = ""
    private var origin = ""
    private weak var web: WKWebView?
    private var request: Task<Void,Never>?
    private var generation = UUID()
    private var lastMessage = ""
    private let defaults = UserDefaults.standard
    private let consent = "ism.backup.enabled"
    private var active: Bool { !account.isEmpty && defaults.string(forKey:consent) == account }
    private var versionKey: String { "ism.backup.version." + account }
    private var hashKey: String { "ism.backup.digest." + account }

    func bind(_ id: String, email: String, origin: String, web: WKWebView) {
        if !account.isEmpty && id != account { detach() }
        self.account=id
        self.email=email
        self.origin=origin
        self.web=web
        notify(lastMessage)
    }

    func detach() {
        generation=UUID()
        request?.cancel()
        request=nil
        defaults.removeObject(forKey:consent)
        account=""
        email=""
        lastMessage=""
        web=nil
    }

    private func notify(_ note: String, data: Any = NSNull()) {
        lastMessage=note
        web?.callAsyncJavaScript("window.respaldoEstado?.(active,busy,note,data)",
            arguments:["active":active,"busy":request != nil,"note":note,"data":data],
            in:nil,in:.page,completionHandler:nil)
    }

    func handle(_ action: String, _ shop: String, raw: String, from vc: UIViewController, web: WKWebView) {
        guard request == nil, !account.isEmpty, web === self.web else { return }
        if action == "read" { send(nil,raw); return }
        guard !shop.isEmpty, shop.utf8.count <= 1_600_000 else {
            notify("La copia supera 1.6 MB. Reduce las fotos y vuelve a intentarlo.")
            return
        }
        if action == "auto" {
            if active && digest(shop) != defaults.string(forKey:hashKey) { send(shop,raw) }
            return
        }
        guard action == "manage", vc.presentedViewController == nil else { return }
        let current=generation
        let dialog=UIAlertController(title:active ? "Copia privada" : "¿Sincronizar con esta cuenta?",
            message:"\(email)\n\nSe guardarán el catálogo, las fotos y los pedidos de práctica al usar la app. Solo este iPhone podrá actualizar la copia. Tus ventas y datos de pago quedan fuera.", preferredStyle:.alert)
        dialog.addAction(UIAlertAction(title:"Cancelar",style:.cancel))
        if active {
            dialog.addAction(UIAlertAction(title:"Pausar sincronización",style:.default){ _ in
                guard current == self.generation else { return }
                self.defaults.removeObject(forKey:self.consent)
                self.notify("En pausa. Se conserva la última copia.")
            })
        }
        dialog.addAction(UIAlertAction(title:active ? "Actualizar ahora" : "Activar y guardar",style:.default){ _ in
            guard current == self.generation else { return }
            self.send(shop,raw)
        })
        vc.present(dialog,animated:true)
    }

    private func digest(_ text: String) -> String {
        SHA256.hash(data:Data(text.utf8)).map { String(format:"%02x",$0) }.joined()
    }

    private func send(_ shop: String?, _ raw: String) {
        let current=generation
        let path=shop == nil ? "/shop/read" : "/shop/save"
        guard let url=URL(string:origin+path) else { return }
        request=Task { @MainActor in
            guard current == generation else { return }
            notify(shop == nil ? "Consultando…" : "Guardando copia…")
            var note="No se pudo conectar. Vuelve a intentarlo desde Cuenta."
            var result: Any=NSNull()
            defer {
                if current == generation {
                    request=nil
                    notify(note,data:result)
                }
            }
            do {
                var values:[String:Any]=["id":account]
                if let shop {
                    let key=try EnVivo.key()
                    let version=defaults.integer(forKey:versionKey)
                    let message=["ISyMarket/shop/1",account,String(version),digest(shop)].joined(separator:"\n")
                    values=["writer":key.publicKey.rawRepresentation.base64EncodedString(),
                            "signature":try key.signature(for:Data(message.utf8)).base64EncodedString(),
                            "version":version,"shop":shop]
                }
                var req=URLRequest(url:url,timeoutInterval:25)
                req.httpMethod="POST"
                req.httpBody=try JSONSerialization.data(withJSONObject:values,options:[.withoutEscapingSlashes])
                req.setValue("application/json",forHTTPHeaderField:"Content-Type")
                req.setValue("Bearer "+raw,forHTTPHeaderField:"Authorization")
                let settings=URLSessionConfiguration.ephemeral
                settings.urlCache=nil
                settings.httpCookieStorage=nil
                settings.urlCredentialStorage=nil
                settings.timeoutIntervalForResource=35
                let session=URLSession(configuration:settings,delegate:DirectOnly(),delegateQueue:nil)
                defer { session.finishTasksAndInvalidate() }
                let (data,response)=try await session.data(for:req)
                guard current == generation else { return }
                switch (response as? HTTPURLResponse)?.statusCode {
                case 401: note="Actualiza tu perfil para revisar la sesión."; return
                case 409: note="La copia está vinculada a otro dispositivo o tiene cambios más recientes. No se reemplazó."; return
                case 413,422: note="Revisa el tamaño de las fotos y los pedidos. La copia anterior se conserva."; return
                case 429: note="Espera dos minutos antes de actualizar."; return
                case 200: break
                default: note="El servicio no pudo completar la solicitud."; return
                }
                guard let body=try JSONSerialization.jsonObject(with:data) as? [String:Any],
                      let version=body["version"] as? Int else { return }
                if let shop {
                    defaults.set(version,forKey:versionKey)
                    defaults.set(digest(shop),forKey:hashKey)
                    defaults.set(account,forKey:consent)
                    note="Copia guardada en tu cuenta."
                } else {
                    result=body
                    note=active ? "Sincronización activada." : ""
                }
            } catch { return }
        }
    }
}
