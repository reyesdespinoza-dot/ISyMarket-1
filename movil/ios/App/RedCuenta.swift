import Foundation

// La consulta /me es de lectura aunque usa POST. Nunca se repite automáticamente
// un canje de código ni una revocación que podría haber llegado al servidor.
enum RedCuenta {
    struct HTTP: Error { let status: Int }

    static func transitorio(_ error: Error) -> Bool {
        if let http = error as? HTTP {
            return [500, 502, 503, 504].contains(http.status)
        }
        guard let fallo = error as? URLError else { return false }
        return [.timedOut, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed,
                .networkConnectionLost].contains(fallo.code)
    }

    @MainActor
    static func solicitar(_ accion: String, reintentando: () async throws -> Void,
                          enviar: () async throws -> Data) async throws -> Data {
        do { return try await enviar() }
        catch {
            guard accion == "me", transitorio(error) else { throw error }
            try Task.checkCancellation()
            try await reintentando()
            try Task.checkCancellation()
            return try await enviar()
        }
    }

    static func mensaje(_ error: Error, accion: String, nube: Bool) -> String {
        if let http = error as? HTTP {
            switch http.status {
            case 401:
                return accion == "pair" ? "Código inválido, usado o vencido. Genera otro en la web." : "Sesión cerrada."
            case 429:
                return accion == "pair" ? "Espera dos minutos y genera otro código." : "Espera dos minutos y toca tu perfil para actualizar."
            case 403: return "El servicio rechazó la solicitud. Revisa el acceso a tu cuenta en la web."
            default: break
            }
        }
        let aviso: String
        if let fallo = error as? URLError {
            switch fallo.code {
            case .notConnectedToInternet, .dataNotAllowed:
                aviso = nube ? "Sin conexión a internet." : "Comprueba la red Wi-Fi y el permiso de red local."
            case .timedOut, .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost, .networkConnectionLost:
                aviso = nube ? "El servidor no respondió a tiempo." : "Comprueba el Wi-Fi y el servidor local."
            case .secureConnectionFailed, .serverCertificateUntrusted, .serverCertificateHasBadDate,
                 .serverCertificateHasUnknownRoot, .serverCertificateNotYetValid, .cancelled:
                return "No se pudo confirmar la conexión segura. Revisa la fecha del iPhone y el certificado del servicio."
            default: aviso = "No se pudo conectar con el servicio."
            }
        } else if error is DecodingError {
            aviso = "La respuesta del servicio está incompleta."
        } else {
            aviso = "El servicio de cuentas no está disponible."
        }
        return aviso + (accion == "pair" ? " Para volver a vincular, genera un código nuevo en la web." :
            " Toca tu perfil para volver a consultar. No necesitas otro código.")
    }
}
