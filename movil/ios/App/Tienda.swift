import Foundation
import Network
import Darwin
import WebKit

// Short-lived, Wi-Fi only, foreground demo. One HTTP request per connection.
// A customer can read the published snapshot or send quantities for pickup.
@MainActor final class Tienda {
    weak var web: WKWebView?
    private var listener: NWListener?
    private var clients = [ObjectIdentifier:NWConnection]()
    private var prefix = ""
    private var address = ""
    private var menu = Data()
    private var attempt = 0
    private var lastOrder = Date.distantPast
    private let assets = [
        "cliente.html":"text/html; charset=utf-8", "vitrina.js":"text/javascript; charset=utf-8",
        "movil.css":"text/css", "centro.css":"text/css", "font-inter.woff2":"font/woff2",
        "font-fraunces.woff2":"font/woff2", "horno.jpg":"image/jpeg", "pan.jpg":"image/jpeg",
        "cuernito.jpg":"image/jpeg", "galleta.jpg":"image/jpeg", "rol.jpg":"image/jpeg"
    ]

    private func wifi() -> String? {
        var first: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&first) == 0 else { return nil }
        defer { freeifaddrs(first) }
        var cursor = first
        while let item = cursor?.pointee {
            cursor = item.ifa_next
            guard String(cString: item.ifa_name) == "en0", let addr = item.ifa_addr,
                  Int32(addr.pointee.sa_family) == AF_INET else { continue }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            if getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 {
                return String(cString: host)
            }
        }
        return nil
    }

    private func notify(_ url: String, _ error: String = "") {
        web?.callAsyncJavaScript("window.tiendaLocal?.(url,error)", arguments: ["url":url,"error":error],
            in: nil, in: .page, completionHandler: nil)
    }

    func stop(_ error: String = "") {
        attempt += 1
        listener?.cancel()
        listener = nil
        for c in clients.values { c.cancel() }
        clients.removeAll()
        menu = Data()
        prefix = ""
        address = ""
        notify("",error)
    }

    func start(_ string: String) {
        stop()
        let current = attempt
        guard let ip = wifi(), let ipv4 = IPv4Address(ip) else { stop("Conecta el iPhone a Wi-Fi y vuelve a intentarlo."); return }
        guard let data = string.data(using: .utf8), data.count <= 2_500_000 else { stop("El catálogo es demasiado grande."); return }
        Task { [self] in
            do {
                let workspace = try IOSWorkspace(rootName: "sandbox-tienda")
                let snapshot = try await workspace.publish(data)
                guard current == attempt, UIApplication.shared.applicationState == .active else { return }
                menu = snapshot
                prefix = "/\(UUID().uuidString)/"
                let params = NWParameters.tcp
                params.requiredInterfaceType = .wifi
                params.requiredLocalEndpoint = .hostPort(host: .ipv4(ipv4), port: .any)
                let server = try NWListener(using: params)
                listener = server
                server.stateUpdateHandler = { [weak self, weak server] state in
                    MainActor.assumeIsolated {
                        guard let self, let server, self.listener === server else { return }
                        switch state {
                        case .ready:
                            guard let port = server.port else { self.stop("Vuelve a abrir la tienda."); return }
                            self.address = "\(ip):\(port.rawValue)"
                            self.notify("http://" + self.address + self.prefix)
                        case .failed, .waiting:
                            self.stop("Revisa el permiso de red local y tu Wi-Fi.")
                        default: break
                        }
                    }
                }
                server.newConnectionHandler = { [weak self, weak server] c in
                    MainActor.assumeIsolated {
                        guard let self, let server, self.listener === server, self.clients.count < 16,
                              !self.address.isEmpty else { c.cancel(); return }
                        self.clients[ObjectIdentifier(c)] = c
                        c.start(queue: .main)
                        DispatchQueue.main.asyncAfter(deadline: .now()+10) { [weak self,weak c] in
                            if let c { self?.close(c) }
                        }
                        self.read(c, Data())
                    }
                }
                server.start(queue: .main)
            } catch {
                if current == attempt { stop("No se pudo abrir la tienda. Revisa tu conexión.") }
            }
        }
    }

    private func close(_ c: NWConnection) {
        clients[ObjectIdentifier(c)] = nil
        c.cancel()
    }

    private func send(_ c: NWConnection, _ body: Data = Data(), _ mime: String = "text/plain", _ status: String = "200 OK") {
        guard clients[ObjectIdentifier(c)] != nil else { return }
        let headers = ["HTTP/1.1 "+status, "Content-Type: "+mime, "Content-Length: \(body.count)",
            "Cache-Control: no-store", "Connection: close", "X-Content-Type-Options: nosniff",
            "Referrer-Policy: no-referrer", "Content-Security-Policy: default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"]
        let payload = Data((headers.joined(separator:"\r\n")+"\r\n\r\n").utf8) + body
        c.send(content: payload, completion: .contentProcessed { [weak self] _ in MainActor.assumeIsolated { self?.close(c) } })
    }

    private func read(_ c: NWConnection, _ previous: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] chunk,_,end,error in
            MainActor.assumeIsolated {
                guard let self, self.clients[ObjectIdentifier(c)] != nil else { return }
                guard let chunk, error == nil, previous.count+chunk.count <= 8192 else { self.close(c); return }
                let data = previous + chunk
                @MainActor func more() { if end { self.close(c) } else { self.read(c,data) } }
                @MainActor func refuse() { self.send(c,Data(),"text/plain","404 Not Found") }
                guard let range = data.range(of: Data("\r\n\r\n".utf8)) else { more(); return }
                let lines = String(decoding:data[..<range.lowerBound],as:UTF8.self).components(separatedBy:"\r\n")
                let request = lines[0].split(separator:" ")
                var h = [String:String]()
                for line in lines.dropFirst() {
                    guard let pos = line.firstIndex(of:":") else { refuse(); return }
                    let key = line[..<pos].lowercased()
                    guard h[key] == nil else { refuse(); return }
                    h[key] = line[line.index(after:pos)...].trimmingCharacters(in:.whitespaces)
                }
                guard request.count == 3, request[2] == "HTTP/1.1", h["host"] == self.address,
                      h["transfer-encoding"] == nil, request[1].hasPrefix(self.prefix) else { refuse(); return }
                let path = String(request[1].dropFirst(self.prefix.count))
                if request[0] == "GET" {
                    if path == "menu.json" { self.send(c,self.menu,"application/json"); return }
                    let file = path.isEmpty ? "cliente.html" : path
                    guard let mime = self.assets[file],
                          let url = Bundle.main.url(forResource:file,withExtension:nil,subdirectory:"Caja"),
                          let bytes = try? Data(contentsOf:url,options:.mappedIfSafe) else { refuse(); return }
                    self.send(c,bytes,mime)
                    return
                }
                guard request[0] == "POST", path == "pedido", h["origin"] == "http://"+self.address,
                      h["content-type"] == "application/json", h["x-mostrador"] == "1",
                      let size = Int(h["content-length"] ?? ""), (1...1024).contains(size) else { refuse(); return }
                let body = data[range.upperBound...]
                if body.count < size { more(); return }
                guard body.count == size, Date().timeIntervalSince(self.lastOrder) >= 0.5,
                      let text = String(data:body,encoding:.utf8), let web = self.web else { refuse(); return }
                self.lastOrder = Date()
                web.callAsyncJavaScript("return window.recibirPedido?.(text)",arguments:["text":text],in:nil,in:.page) { result in
                    guard case .success(let value) = result, let number = value as? Int, number > 0 else { refuse(); return }
                    self.send(c,Data("{\"number\":\(number)}".utf8),"application/json")
                }
            }
        }
    }
}
