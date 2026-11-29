// swift-tools-version: 6.0
// McCluster for Mac — staging build. Builds with the macOS Command Line Tools alone (no Xcode needed).
import PackageDescription

let package = Package(
    name: "McClusterMac",
    platforms: [.macOS(.v14), .iOS(.v17)],
    products: [
        // Platform-neutral API, state and Keychain code, shared with a future iOS target.
        .library(name: "McClusterKit", targets: ["McClusterKit"]),
        .executable(name: "McClusterStaging", targets: ["McClusterStaging"]),
    ],
    targets: [
        .target(name: "McClusterKit"),
        .executableTarget(name: "McClusterStaging", dependencies: ["McClusterKit"]),
        // Behavior checks runnable without Xcode's test macro plugins.
        .executableTarget(name: "McClusterKitChecks", dependencies: ["McClusterKit"]),
    ],
    swiftLanguageModes: [.v5]
)
