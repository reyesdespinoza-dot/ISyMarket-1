// Adapted from ISyCodeMovil 08064d2, Sources/Workspace/Workspace.swift.
// Only the private Application Support workspace is needed by ISyMarket.
/*
MIT License

Copyright (c) 2026 OpencodeNative Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import Foundation
private enum WorkspaceError: Error { case pathNotInSandbox(String) }

actor IOSWorkspace {
    public let rootURL: URL

    private let fileManager = FileManager.default

    public init(rootName: String = "workspace") throws {
        // Directorio base en Application Support (persistente, privado a la app)
        let appSupport = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        let baseDir = appSupport.appendingPathComponent("ISyMarket", isDirectory: true)

        try fileManager.createDirectory(at: baseDir, withIntermediateDirectories: true)

        let normalizedBase = baseDir.standardizedFileURL
        let workspaceURL = normalizedBase.appendingPathComponent(rootName, isDirectory: true).standardizedFileURL
        guard workspaceURL.deletingLastPathComponent().path == normalizedBase.path else {
            throw WorkspaceError.pathNotInSandbox("Workspace name must be a single directory name")
        }
        try fileManager.createDirectory(at: workspaceURL, withIntermediateDirectories: true)
        let resolvedWorkspace = workspaceURL.resolvingSymlinksInPath().standardizedFileURL
        let resolvedBase = normalizedBase.resolvingSymlinksInPath().standardizedFileURL
        guard resolvedWorkspace.deletingLastPathComponent().path == resolvedBase.path else {
            throw WorkspaceError.pathNotInSandbox("Workspace root resolves outside Application Support")
        }
        self.rootURL = resolvedWorkspace
    }

    /// Verifica que una ruta relativa está dentro de las raíces permitidas
    private func resolveAndValidate(_ relativePath: String) throws -> URL {
        let cleaned = relativePath.replacingOccurrences(of: "\\", with: "/")
            .split(separator: "/")
            .filter { !$0.isEmpty && $0 != "." }
            .joined(separator: "/")

        // Construir la ruta desde la raíz y rechazar symlinks en cualquier
        // componente. Canonicalizar solo después de detectar enlaces evita
        // que un enlace dentro del workspace apunte a Documents/tmp u otra
        // carpeta del contenedor de la app.
        var url = rootURL
        for component in cleaned.split(separator: "/") {
            if component == ".." {
                throw WorkspaceError.pathNotInSandbox("Path traversal not allowed: \(relativePath)")
            }
            url.appendPathComponent(String(component))
            if (try? fileManager.destinationOfSymbolicLink(atPath: url.path)) != nil {
                throw WorkspaceError.pathNotInSandbox("Symbolic links are not allowed: \(relativePath)")
            }
        }

        let resolved = url.resolvingSymlinksInPath().standardizedFileURL
        let rootPath = rootURL.standardizedFileURL.path
        let resolvedPath = resolved.path
        guard resolvedPath == rootPath || resolvedPath.hasPrefix(rootPath + "/") else {
            throw WorkspaceError.pathNotInSandbox("Path not in allowed roots: \(url.path)")
        }

        return url
    }


    // Only the customer-facing catalog crosses this boundary.
    func publish(_ data: Data) throws -> Data {
        let url = try resolveAndValidate("menu.json")
        try data.write(to: url, options: .atomic)
        return try Data(contentsOf: url)
    }
}
