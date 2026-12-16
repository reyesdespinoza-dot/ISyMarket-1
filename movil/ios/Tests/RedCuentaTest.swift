import Foundation

@main
struct PruebasRed {
    @MainActor static func main() async throws {
        let ok = Data([42])
        for action in ["me", "pair", "logout"] {
            let errors: [Error] = [URLError(.timedOut), URLError(.cannotFindHost),
                URLError(.networkConnectionLost), RedCuenta.HTTP(status:503),
                RedCuenta.HTTP(status:401), RedCuenta.HTTP(status:403), RedCuenta.HTTP(status:429),
                URLError(.notConnectedToInternet), URLError(.serverCertificateUntrusted)]
            for (i,error) in errors.enumerated() {
                let retry = action == "me" && i < 4
                var attempts = 0, pauses = 0
                do {
                    let result = try await RedCuenta.solicitar(action, reintentando: { pauses += 1 }) {
                        attempts += 1
                        if attempts == 1 { throw error }
                        return ok
                    }
                    precondition(retry && result == ok)
                } catch { precondition(!retry) }
                precondition(attempts == (retry ? 2 : 1) && pauses == attempts - 1)
            }
        }
        var attempts = 0
        do {
            _ = try await RedCuenta.solicitar("me", reintentando: {}) {
                attempts += 1
                throw URLError(.timedOut)
            }
            fatalError("Se esperaba un error")
        } catch { precondition(attempts == 2) }
        let cancelled = Task { @MainActor in
            try await RedCuenta.solicitar("me", reintentando: {
                withUnsafeCurrentTask { $0?.cancel() }
            }) {
                attempts += 1
                throw URLError(.timedOut)
            }
        }
        do { _ = try await cancelled.value; fatalError("Faltó cancelar") }
        catch is CancellationError { precondition(attempts == 3) }
        let timeout = URLError(.timedOut)
        precondition(RedCuenta.mensaje(timeout, accion:"me", nube:true).contains("No necesitas otro código"))
        precondition(RedCuenta.mensaje(timeout, accion:"pair", nube:true).contains("código nuevo"))
        precondition(RedCuenta.mensaje(RedCuenta.HTTP(status:503), accion:"me", nube:true).contains("servicio"))
        print("OK · 27 escenarios de red, límite de reintentos, cancelación y mensajes")
    }
}
