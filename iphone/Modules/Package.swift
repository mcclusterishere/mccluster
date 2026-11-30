// swift-tools-version: 6.0
// McCluster iPhone app modules. The Owner area is its own library so it can become a separate app later.
import PackageDescription

let package = Package(
    name: "McClusterModules",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "McClusterDesign", targets: ["McClusterDesign"]),
        .library(name: "McClusterPublic", targets: ["McClusterPublic"]),
        .library(name: "McClusterOwner", targets: ["McClusterOwner"]),
        .library(name: "McClusterUprise", targets: ["McClusterUprise"]),
    ],
    dependencies: [.package(name: "McClusterMac", path: "../../desktop/macos")],
    targets: [
        .target(name: "McClusterDesign", resources: [.process("Resources")]),
        .target(name: "McClusterPublic", dependencies: ["McClusterDesign", .product(name: "McClusterKit", package: "McClusterMac")]),
        .target(name: "McClusterOwner", dependencies: ["McClusterDesign", .product(name: "McClusterKit", package: "McClusterMac")]),
        // Equity Uprise: creator workspaces, invite links and the visitor home (staging fixture contracts for now).
        .target(name: "McClusterUprise", dependencies: ["McClusterDesign", .product(name: "McClusterKit", package: "McClusterMac")]),
    ],
    swiftLanguageModes: [.v5]
)
