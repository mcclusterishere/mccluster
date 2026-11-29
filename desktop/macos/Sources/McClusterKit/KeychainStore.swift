import Foundation
import Security

/// Keeps the signed-in owner session for one staging Core in the login Keychain
/// (this device only, available while unlocked). Nothing is written to disk by the app itself.
public struct KeychainStore: Sendable {
    public let service: String
    public init(service: String = "org.mccluster.staging.owner-session") { self.service = service }

    private func query(_ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    public func save(_ data: Data, account: String) throws {
        SecItemDelete(query(account) as CFDictionary)
        var item = query(account)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw McClusterError.unexpected("Keychain refused to save the session (\(status)).") }
    }

    public func load(account: String) -> Data? {
        var item = query(account)
        item[kSecReturnData as String] = true
        item[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(item as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    public func delete(account: String) { SecItemDelete(query(account) as CFDictionary) }

    /// Removes every session this app stored, for every staging Core.
    public func deleteAll() {
        SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service] as CFDictionary)
    }
}
