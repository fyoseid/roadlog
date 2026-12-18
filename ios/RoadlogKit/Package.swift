// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "RoadlogKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "RoadlogKit", targets: ["RoadlogKit"])],
    targets: [
        .target(name: "RoadlogKit"),
        .testTarget(name: "RoadlogKitTests", dependencies: ["RoadlogKit"], resources: [.copy("Resources/roadlog-engine.js"), .copy("Resources/golden.json"), .copy("Resources/drives")]),
    ]
)
