import Foundation
@testable import McClusterKit

// Swift Testing and XCTest need Xcode's macro plugins; this runner checks the same behavior with the
// Command Line Tools alone. `swift run McClusterKitChecks` exits nonzero on any failure.
nonisolated(unsafe) var failures: [String] = []
nonisolated(unsafe) var current = ""

func check(_ condition: @autoclosure () throws -> Bool, _ message: String = "", file: String = #fileID, line: Int = #line) rethrows {
    if try !condition() { failures.append("\(current) \(file):\(line) \(message)") }
}
func fail(_ message: String, file: String = #fileID, line: Int = #line) { failures.append("\(current) \(file):\(line) \(message)") }
func expectThrows<E: Error & Equatable>(_ expected: E, file: String = #fileID, line: Int = #line, _ body: () throws -> Any) {
    do { _ = try body(); fail("expected \(expected), nothing thrown", file: file, line: line) }
    catch let error as E where error == expected {}
    catch { fail("expected \(expected), got \(error)", file: file, line: line) }
}
func expectThrows<E: Error>(_ type: E.Type, file: String = #fileID, line: Int = #line, _ body: () throws -> Any) {
    do { _ = try body(); fail("expected \(type), nothing thrown", file: file, line: line) }
    catch is E {} catch { fail("expected \(type), got \(error)", file: file, line: line) }
}

let cases: [(String, () async throws -> Void)] = [
    ("credential shape and redaction", { SecretTests.credentialShapeAndRedaction() }),
    ("credential consumed once then wiped", { SecretTests.consumeHandsBytesOnceThenWipes() }),
    ("staging environment is loopback only", { try EnvironmentTests.decodesLoopbackStagingOnly() }),
    ("state file must be private and current", { try EnvironmentTests.refusesReadableOrExpiredStateFiles() }),
    ("Core tool replies unwrap", { try ToolReplyTests.unwrapsNestedResults() }),
    ("Core refusals surface without credentials", { ToolReplyTests.surfacesRefusalsWithoutCredentials() }),
    ("pairing states", { PairingStateTests.derivesEachState() }),
    ("device match", { PairingStateTests.matchesNewestMacWithThisName() }),
    ("receipt verifies pinned node", { ReceiptTests.verifiesPinnedNodeFromCoreLease() }),
    ("installer arguments carry no credential", { InstallerTests.argumentsNeverCarryACredential() }),
    ("roles, nearby devices and clusters decode", { try ClusterTests.decodesRolesNearbyAndClusters() }),
    ("credential typed once at hidden prompt", { try await InstallerTests.typesTheCredentialOnceAfterThePromptAndRedactsOutput() }),
]
var passed = 0
for (name, body) in cases {
    current = name
    let before = failures.count
    do { try await body() } catch { failures.append("\(name): threw \(error)") }
    if failures.count == before { passed += 1; print("✔ \(name)") } else { print("✖ \(name)") }
}
print("\(passed)/\(cases.count) checks passed")
failures.forEach { print("  FAIL \($0)") }
exit(failures.isEmpty ? 0 : 1)
