import Foundation
import McClusterKit

// `McCluster Staging --proof <evidence.json>` drives the same AppModel actions the
// System → Pair This Mac buttons call, without a window, and records sanitized evidence.
if let index = CommandLine.arguments.firstIndex(of: "--proof") {
    let output = CommandLine.arguments.indices.contains(index + 1) ? CommandLine.arguments[index + 1] : nil
    Task { @MainActor in exit(await ProofRunner(output: output).run()) }
    RunLoop.main.run()
} else {
    McClusterStagingApp.main()
}
