// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "ISyMarket",
    platforms: [.iOS(.v16)],
    products: [.library(name: "ISyMarket", targets: ["ISyMarket"])],
    targets: [.target(name: "ISyMarket", path: "App", swiftSettings: [.swiftLanguageMode(.v5)])]
)
