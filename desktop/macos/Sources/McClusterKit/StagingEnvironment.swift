import Foundation

public enum McClusterError: LocalizedError, Equatable {
    case environmentMissing(String)
    case environmentUnsafe(String)
    case environmentExpired
    case http(Int, String)
    case refused(String)
    case unexpected(String)

    public var errorDescription: String? {
        switch self {
        case .environmentMissing(let path):
            #if os(macOS)
            return "No isolated staging Core is running. Start it, then reopen this screen. (Expected its private state file at \(path).)"
            #else
            return "This device has no staging connection yet. The owner places the staging state file in this app's Documents folder (\((path as NSString).lastPathComponent))."
            #endif
        case .environmentUnsafe(let reason): return "The staging state file is not private: \(reason)"
        case .environmentExpired: return "This isolated staging Core has expired. Start a new one."
        case .http(let status, let message): return "Core answered \(status): \(message)"
        case .refused(let message): return message
        case .unexpected(let message): return message
        }
    }
}

/// The nonsecret facts about one running isolated staging Core, read from the private
/// (mode 0600) state file that `scripts/owner-workspace-staging.mjs` writes.
public struct StagingEnvironment: Decodable, Equatable, Sendable {
    public struct MacWorker: Decodable, Equatable, Sendable {
        public let nodePath: String
        public let installer: String
        enum CodingKeys: String, CodingKey { case nodePath = "node_path", installer }
    }

    public let port: Int
    public let accessCode: String
    public let expiresAt: Date
    public let orgId: String
    public let computeURL: URL
    public let caFile: String
    public let macWorker: MacWorker

    enum CodingKeys: String, CodingKey {
        case port, accessCode = "access_code", expiresAt = "expires_at", orgId = "org_id"
        case computeURL = "compute_url", caFile = "ca_file", macWorker = "mac_worker"
    }

    public var name: String { "Isolated staging" }
    /// The staging owner API listens only on this Mac's loopback interface.
    public var baseURL: URL { URL(string: "http://127.0.0.1:\(port)")! }
    public var coordinatorIsLoopback: Bool { ["localhost", "127.0.0.1"].contains(computeURL.host ?? "") }

    /// Where this device finds the staging Core's private state. On a Mac it is the file the staging
    /// server writes. On iPhone, iPad, Watch and Vision it is a copy placed in the app's own Documents
    /// container by the owner (simulator: `xcrun simctl get_app_container … data`), never bundled.
    public static var defaultStateFile: URL {
        #if os(macOS)
        return FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/McCluster Staging/staging-state.json")
        #else
        return FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("staging-state.json")
        #endif
    }

    #if os(macOS)
    /// Worker state for staging is kept apart from a future production install.
    public static var workerStateRoot: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/McCluster Node Staging")
    }
    #endif

    public static func decode(_ data: Data) throws -> StagingEnvironment {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let text = try decoder.singleValueContainer().decode(String.self)
            if let date = ISO8601DateFormatter.withFractionalSeconds.date(from: text) ?? ISO8601DateFormatter().date(from: text) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Bad date \(text)"))
        }
        let environment = try decoder.decode(StagingEnvironment.self, from: data)
        guard environment.computeURL.scheme == "https", environment.coordinatorIsLoopback else {
            throw McClusterError.environmentUnsafe("the coordinator must be this Mac's loopback HTTPS staging Core")
        }
        return environment
    }

    public static func load(from file: URL = defaultStateFile, now: Date = Date()) throws -> StagingEnvironment {
        let manager = FileManager.default
        guard let attributes = try? manager.attributesOfItem(atPath: file.path) else { throw McClusterError.environmentMissing(file.path) }
        if attributes[.type] as? FileAttributeType != .typeRegular { throw McClusterError.environmentUnsafe("it is not a regular file") }
        if let mode = attributes[.posixPermissions] as? Int, mode & 0o077 != 0 { throw McClusterError.environmentUnsafe("other users can read it") }
        if let size = attributes[.size] as? Int, size > 65_536 { throw McClusterError.environmentUnsafe("it is too large") }
        let environment = try decode(try Data(contentsOf: file))
        if environment.expiresAt <= now { throw McClusterError.environmentExpired }
        return environment
    }
}

extension ISO8601DateFormatter {
    static let withFractionalSeconds: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
}

public func parseCoreDate(_ text: String?) -> Date? {
    guard let text else { return nil }
    return ISO8601DateFormatter.withFractionalSeconds.date(from: text) ?? ISO8601DateFormatter().date(from: text)
}
