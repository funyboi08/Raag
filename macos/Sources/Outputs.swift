import AudioToolbox
import CoreAudio
import Foundation

/// The speakers and headphones this Mac can play to, one at a time or several at once.
///
/// Several at once uses macOS's own Multi-Output Device, the one Audio MIDI Setup makes. A web view always plays to the
/// Mac's chosen output, so the choice made here is the Mac's, as it would be in Control Center. Raag takes its
/// combined output away again when it quits.
@MainActor
final class Outputs {
    var onChange: (() -> Void)?
    private static let prefix = "app.raag.outputs."
    private static let system = AudioObjectID(kAudioObjectSystemObject)
    private var heard: [(AudioObjectID, AudioObjectPropertyAddress, AudioObjectPropertyListenerBlock)] = []
    private var settling = false      // Raag is changing the output itself.
    private var pending = false

    init() {
        clearLeftovers()
        for property in [kAudioHardwarePropertyDevices, kAudioHardwarePropertyDefaultOutputDevice] { listen(Self.system, Self.at(property)) }
    }

    // MARK: What there is

    private struct Device { let id: AudioObjectID, uid: String, name: String, transport: UInt32 }

    private func devices() -> [Device] {
        Self.ids(Self.system, Self.at(kAudioHardwarePropertyDevices)).compactMap { id in
            guard !Self.ids(id, Self.at(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeOutput)).isEmpty,
                  Self.number(id, Self.at(kAudioDevicePropertyIsHidden)) != 1,
                  Self.number(id, Self.at(kAudioDevicePropertyDeviceCanBeDefaultDevice, kAudioObjectPropertyScopeOutput)) == 1,
                  let uid = Self.text(id, kAudioDevicePropertyDeviceUID) else { return nil }
            return Device(id: id, uid: uid, name: Self.text(id, kAudioObjectPropertyName) ?? "Speaker", transport: Self.number(id, Self.at(kAudioDevicePropertyTransportType)) ?? 0)
        }
    }

    private var chosen: AudioObjectID { Self.ids(Self.system, Self.at(kAudioHardwarePropertyDefaultOutputDevice)).first ?? 0 }
    private func isGroup(_ d: Device) -> Bool { d.transport == kAudioDeviceTransportTypeAggregate }

    /// The devices that play now: one, or the parts of Raag's combined output.
    private func playing(_ all: [Device]) -> [String] {
        guard let now = all.first(where: { $0.id == chosen }) else { return [] }
        return now.uid.hasPrefix(Self.prefix) ? Self.parts(now.id).filter { uid in all.contains { $0.uid == uid } } : [now.uid]
    }

    func state() -> [String: Any] {
        let all = devices(), on = playing(all)
        // A combined output that someone made in Audio MIDI Setup is only worth showing while it is in use.
        let list = all.filter { !$0.uid.hasPrefix(Self.prefix) && (!isGroup($0) || on.contains($0.uid)) }.map { d -> [String: Any] in
            ["id": d.uid, "name": d.name, "kind": kind(d), "on": on.contains(d.uid), "level": Self.level(d.id) ?? NSNull(), "joins": !isGroup(d)]
        }
        return ["list": list, "many": true]
    }

    private func kind(_ d: Device) -> String {
        switch d.transport {
        case kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE: return "bluetooth"
        // The headphone socket and the speakers share one kind of connection, and only the data source tells them apart.
        case kAudioDeviceTransportTypeBuiltIn: return Self.number(d.id, Self.at(kAudioDevicePropertyDataSource, kAudioObjectPropertyScopeOutput)) == 0x6864_706E /* hdpn */ ? "wired" : "builtin"
        case kAudioDeviceTransportTypeHDMI, kAudioDeviceTransportTypeDisplayPort: return "screen"
        case kAudioDeviceTransportTypeAirPlay: return "airplay"
        case kAudioDeviceTransportTypeUSB: return "usb"
        default: return "other"
        }
    }

    // MARK: Choosing

    struct Problem: LocalizedError { let errorDescription: String? }

    /// Plays to exactly these devices.
    func play(to wanted: [String]) throws {
        let all = devices(), picked = all.filter { wanted.contains($0.uid) && !$0.uid.hasPrefix(Self.prefix) }
        guard !picked.isEmpty else { throw Problem(errorDescription: "Leave at least one device on.") }
        settling = true
        defer { settling = false; changed() }
        let old = all.filter { $0.uid.hasPrefix(Self.prefix) }
        if old.isEmpty, picked.count > 1 { UserDefaults.standard.set(playing(all).first, forKey: "outputBefore") }
        if picked.count == 1 { try choose(picked[0].id) } else {
            guard !picked.contains(where: isGroup) else { throw Problem(errorDescription: "\(picked.first(where: isGroup)!.name) already combines devices. Turn it off first.") }
            // The first device keeps time and the others follow it, so they do not drift apart. A wired one keeps time best.
            let order = picked.sorted { rank($0) < rank($1) }
            var made = AudioObjectID(0)
            let status = AudioHardwareCreateAggregateDevice([
                kAudioAggregateDeviceNameKey: order.map(\.name).joined(separator: " + "),
                kAudioAggregateDeviceUIDKey: Self.prefix + UUID().uuidString,
                kAudioAggregateDeviceIsStackedKey: 1,
                kAudioAggregateDeviceMainSubDeviceKey: order[0].uid,
                kAudioAggregateDeviceSubDeviceListKey: order.enumerated().map { [kAudioSubDeviceUIDKey: $1.uid, kAudioSubDeviceDriftCompensationKey: $0 == 0 ? 0 : 1] as [String: Any] },
            ] as CFDictionary, &made)
            guard status == noErr else { throw Problem(errorDescription: "macOS could not play to these devices together (\(status)).") }
            do { try choose(made) } catch { AudioHardwareDestroyAggregateDevice(made); throw error }
        }
        for d in old { AudioHardwareDestroyAggregateDevice(d.id) }
    }

    private func rank(_ d: Device) -> Int { switch kind(d) { case "builtin", "wired": 0; case "usb", "screen": 1; case "bluetooth", "airplay": 3; default: 2 } }

    /// The new output takes a moment to be ready, and until then macOS quietly keeps the old one.
    private func choose(_ id: AudioObjectID) throws {
        var a = Self.at(kAudioHardwarePropertyDefaultOutputDevice), wanted = id
        for _ in 0..<20 {
            let status = AudioObjectSetPropertyData(Self.system, &a, 0, nil, UInt32(MemoryLayout<AudioObjectID>.size), &wanted)
            if status == noErr, chosen == id { return }
            usleep(25_000)
        }
        throw Problem(errorDescription: "macOS did not switch to that device. Try again.")
    }

    func level(_ uid: String, _ value: Double) {
        guard let d = devices().first(where: { $0.uid == uid }) else { return }
        var a = Self.volume, v = Float32(min(1, max(0, value)))
        AudioObjectSetPropertyData(d.id, &a, 0, nil, UInt32(MemoryLayout<Float32>.size), &v)
    }

    /// Hands the sound back to one ordinary device before Raag quits.
    func close() {
        onChange = nil
        for (id, address, block) in heard { var a = address; AudioObjectRemovePropertyListenerBlock(id, &a, .main, block) }
        heard = []
        clearLeftovers()
    }

    /// Also run at launch, in case Raag was stopped before it could tidy up.
    private func clearLeftovers() {
        let all = devices(), ours = all.filter { $0.uid.hasPrefix(Self.prefix) }
        guard !ours.isEmpty else { return }
        if let now = ours.first(where: { $0.id == chosen }) {
            let parts = Self.parts(now.id).compactMap { uid in all.first { $0.uid == uid } }, before = UserDefaults.standard.string(forKey: "outputBefore")
            if let d = parts.first(where: { $0.uid == before }) ?? parts.first ?? all.first(where: { $0.transport == kAudioDeviceTransportTypeBuiltIn }) { try? choose(d.id) }
        }
        for d in ours { AudioHardwareDestroyAggregateDevice(d.id) }
    }

    // MARK: Changes from outside

    private func listen(_ id: AudioObjectID, _ address: AudioObjectPropertyAddress) {
        var a = address
        let block: AudioObjectPropertyListenerBlock = { [weak self] _, _ in MainActor.assumeIsolated { self?.changed() } }
        if AudioObjectAddPropertyListenerBlock(id, &a, .main, block) == noErr { heard.append((id, address, block)) }
    }

    /// Connecting one pair of headphones causes a burst of these, so answer once it is over.
    private func changed() {
        guard !pending else { return }
        pending = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
            guard let self else { return }
            pending = false
            guard !settling else { return changed() }
            tidy()
            onChange?()
        }
    }

    /// One of the combined devices left, or another output was picked in Control Center: the combination has to follow.
    private func tidy() {
        let all = devices()
        guard let ours = all.first(where: { $0.uid.hasPrefix(Self.prefix) }) else { return }
        if ours.id != chosen { AudioHardwareDestroyAggregateDevice(ours.id); return }
        let there = playing(all)
        guard there.count < Self.parts(ours.id).count else { return }
        if there.isEmpty { clearLeftovers() } else { try? play(to: there) }
    }

    // MARK: Reading Core Audio

    private static let volume = at(kAudioHardwareServiceDeviceProperty_VirtualMainVolume, kAudioObjectPropertyScopeOutput)
    private static func at(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }

    private static func ids(_ object: AudioObjectID, _ address: AudioObjectPropertyAddress) -> [AudioObjectID] {
        var a = address, size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(object, &a, 0, nil, &size) == noErr, size > 0 else { return [] }
        var out = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        return AudioObjectGetPropertyData(object, &a, 0, nil, &size, &out) == noErr ? out : []
    }

    private static func number(_ object: AudioObjectID, _ address: AudioObjectPropertyAddress) -> UInt32? {
        var a = address, value: UInt32 = 0, size = UInt32(MemoryLayout<UInt32>.size)
        return AudioObjectGetPropertyData(object, &a, 0, nil, &size, &value) == noErr ? value : nil
    }

    private static func level(_ object: AudioObjectID) -> Double? {
        var a = volume, value: Float32 = 0, size = UInt32(MemoryLayout<Float32>.size)
        guard AudioObjectHasProperty(object, &a), AudioObjectGetPropertyData(object, &a, 0, nil, &size, &value) == noErr else { return nil }
        return Double(value)
    }

    private static func object<T: AnyObject>(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector, _ type: T.Type) -> T? {
        var a = at(selector), value: Unmanaged<T>?, size = UInt32(MemoryLayout<Unmanaged<T>?>.size)
        return AudioObjectGetPropertyData(id, &a, 0, nil, &size, &value) == noErr ? value?.takeRetainedValue() : nil
    }
    private static func text(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? { object(id, selector, NSString.self) as String? }
    private static func parts(_ group: AudioObjectID) -> [String] { object(group, kAudioAggregateDevicePropertyFullSubDeviceList, NSArray.self) as? [String] ?? [] }
}
