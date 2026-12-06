import Foundation

/// A one-time pairing credential held only in memory. It is never logged, printed, stored,
/// placed in a URL or passed as a process argument, and it is wiped after its single use.
public final class SecretBytes: @unchecked Sendable, CustomStringConvertible, CustomDebugStringConvertible {
    private var bytes: [UInt8]
    private let lock = NSLock()

    public init(_ text: String) { bytes = Array(text.utf8) }

    /// Core issues `mcen1_` followed by 43 URL-safe base64 characters.
    public var hasEnrollmentShape: Bool {
        lock.lock(); defer { lock.unlock() }
        guard bytes.count == 49, bytes.starts(with: Array("mcen1_".utf8)) else { return false }
        return bytes.dropFirst(6).allSatisfy { byte in
            (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte) || byte == 45 || byte == 95
        }
    }

    public var isWiped: Bool { lock.lock(); defer { lock.unlock() }; return bytes.isEmpty }

    /// Hands the bytes to `body` once, then overwrites and releases them.
    public func consume<T>(_ body: ([UInt8]) throws -> T) rethrows -> T {
        lock.lock(); defer { wipeLocked(); lock.unlock() }
        return try body(bytes)
    }

    public func wipe() { lock.lock(); wipeLocked(); lock.unlock() }
    private func wipeLocked() { for index in bytes.indices { bytes[index] = 0 }; bytes.removeAll() }
    deinit { wipeLocked() }

    public var description: String { "<pairing credential redacted>" }
    public var debugDescription: String { description }
}

/// Removes anything shaped like a pairing credential from text before it reaches the screen.
public func redactCredentials(_ text: String) -> String {
    text.replacingOccurrences(of: #"mcen1_[A-Za-z0-9_-]+"#, with: "mcen1_[redacted]", options: .regularExpression)
}
