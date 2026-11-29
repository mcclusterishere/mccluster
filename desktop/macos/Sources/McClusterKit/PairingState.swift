import Foundation

/// The state System → Pair This Mac shows, derived from the worker's own local status and
/// Core's device record. Core is authoritative for connected, paused, revoked and heartbeat.
public enum PairingState: Equatable, Sendable {
    case unpaired
    case paired(detail: String)
    case online(lastSeen: Date, detail: String)
    case error(String)

    /// A heartbeat is "fresh" within two 30-second worker heartbeat intervals.
    public static let freshHeartbeat: TimeInterval = 60

    public var title: String {
        switch self {
        case .unpaired: return "Unpaired"
        case .paired: return "Paired"
        case .online: return "Online"
        case .error: return "Error"
        }
    }

    public static func derive(local: LocalWorkerStatus?, localError: String?, device: Device?, now: Date = Date()) -> PairingState {
        if let device {
            if device.state == "revoked" { return .error("Core revoked this device key. \(device.recovery)") }
            if let seen = device.lastSeen, now.timeIntervalSince(seen) <= freshHeartbeat, device.state != "offline" {
                return .online(lastSeen: seen, detail: device.stateLabel)
            }
            return .paired(detail: "\(device.stateLabel). \(device.recovery)")
        }
        if let localError { return .error(localError) }
        if let local, local.enrollmentRecorded {
            return .error("This Mac recorded an enrollment, but this staging Core has no matching device. Its identity may belong to another Core; use a fresh staging state directory.")
        }
        return .unpaired
    }

    /// The Core device for this Mac: the most recently enrolled macOS device with this name.
    public static func match(_ devices: [Device], name: String) -> Device? {
        devices
            .filter { $0.displayName == name && $0.platform == "darwin" }
            .max { ($0.enrolledAt ?? "") < ($1.enrolledAt ?? "") }
    }
}
