import CoreBluetooth
import Foundation
import IOBluetooth
import Network

// AirReps Studio macOS Companion Bridge
//
// Solves two macOS-only browser Bluetooth limitations while keeping all protocol
// logic inside AirReps Studio (https://studio.airpodsreplicas.com):
//   1. Issue #1 (Pro 2 V5.2 TB / AB1562AE): CoreBluetooth
//      retrieveConnectedPeripherals(withServices:) finds already-connected Airoha
//      RACE GATT earbuds that macOS Chrome hides or stalls on in Web Bluetooth.
//   2. Issue #6 (Pro 2 V5.4 Huilian): parses raw SDP attribute 4
//      (ProtocolDescriptorList) directly so uint32-encoded RFCOMM channel IDs
//      (e.g. SL_SPP ch 3) are opened accurately instead of Apple IOBluetooth's
//      buggy getRFCOMMChannelID() returning ch 1 (Handsfree).
//
// Listens strictly on loopback 127.0.0.1:47321 and checks Origin headers.

let BRIDGE_VERSION = "1.13.1-dev"
let DEFAULT_PORT: UInt16 = 47321

let AIROHA_GATT_SERVICE = CBUUID(string: "5052494D-2DAB-0341-6972-6F6861424C45")
let AIROHA_GATT_TX = CBUUID(string: "43484152-2DAB-3241-6972-6F6861424C45")
let AIROHA_GATT_RX = CBUUID(string: "43484152-2DAB-3141-6972-6F6861424C45")

let HUILIAN_GATT_SERVICE = CBUUID(string: "0000FFF0-0000-1000-8000-00805F9B34FB")
let HUILIAN_GATT_TX = CBUUID(string: "0000FFF1-0000-1000-8000-00805F9B34FB")
let HUILIAN_GATT_RX = CBUUID(string: "0000FFF2-0000-1000-8000-00805F9B34FB")

let AIROHA_SPP_BYTES: [UInt8] = [
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x99, 0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF,
]

struct BridgeDevice: Codable {
  let id: String
  let name: String
  let mode: String       // "ble" | "rfcomm"
  let `protocol`: String // "airoha" | "huilian" | "spp"
  let channel: Int?
  let address: String?
  let detail: String
  let connected: Bool
  let pnpVendorId: Int?
  let pnpProductId: Int?
}

func isAllowedOrigin(_ origin: String?) -> Bool {
  guard let raw = origin?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
    // Allow non-browser local CLI diagnostics (no Origin header).
    return true
  }
  let lower = raw.lowercased()
  if lower == "https://studio.airpodsreplicas.com" { return true }
  if lower.hasPrefix("http://localhost:") || lower == "http://localhost" { return true }
  if lower.hasPrefix("http://127.0.0.1:") || lower == "http://127.0.0.1" { return true }
  if lower.hasPrefix("https://localhost:") || lower == "https://localhost" { return true }
  return false
}

// MARK: - Raw SDP Attribute 4 (ProtocolDescriptorList) RFCOMM parser

func uuidBytes(from element: IOBluetoothSDPDataElement) -> [UInt8]? {
  guard element.getTypeDescriptor() == 3 else { return nil }
  if let uuid = element.getUUIDValue() {
    let len = Int(uuid.length)
    guard len > 0 else { return nil }
    let ptr = uuid.bytes
    return Array(UnsafeBufferPointer(start: ptr.assumingMemoryBound(to: UInt8.self), count: len))
  }
  if let data = element.getDataValue() {
    return [UInt8](data)
  }
  return nil
}

func uuidMatchesShort(_ bytes: [UInt8], _ shortId: UInt16) -> Bool {
  let hi = UInt8((shortId >> 8) & 0xFF)
  let lo = UInt8(shortId & 0xFF)
  if bytes.count == 2 {
    return bytes[0] == hi && bytes[1] == lo
  }
  if bytes.count == 4 {
    return bytes[0] == 0x00 && bytes[1] == 0x00 && bytes[2] == hi && bytes[3] == lo
  }
  if bytes.count == 16 {
    // A vendor UUID can share the same first four bytes.
    return bytes == [0, 0, hi, lo, 0, 0, 0x10, 0, 0x80, 0, 0, 0x80, 0x5F, 0x9B, 0x34, 0xFB]
  }
  return false
}

// A present RFCOMM descriptor is authoritative. Never fall back to the
// macOS channel-1 result for an invalid or ambiguous raw channel (#6).
func resolveRFCOMMChannel(_ descriptors: [([UInt8], Int?)], fallback: () -> UInt8?) -> UInt8? {
  let rfcomm = descriptors.filter { uuidMatchesShort($0.0, 0x0003) }
  guard !rfcomm.isEmpty else { return fallback() }
  guard rfcomm.count == 1, let ch = rfcomm[0].1, (1...30).contains(ch) else { return nil }
  return UInt8(ch)
}

func extractRFCOMMChannelFromRawSDP(_ record: IOBluetoothSDPServiceRecord) -> UInt8? {
  let outer = record.getAttributeDataElement(4)?.getArrayValue() as? [IOBluetoothSDPDataElement] ?? []
  let descriptors = outer.compactMap { proto -> ([UInt8], Int?)? in
    guard let inner = proto.getArrayValue() as? [IOBluetoothSDPDataElement],
          let first = inner.first, let bytes = uuidBytes(from: first) else { return nil }
    return (bytes, inner.count >= 2 ? inner[1].getNumberValue()?.intValue : nil)
  }
  return resolveRFCOMMChannel(descriptors) {
    var ch: BluetoothRFCOMMChannelID = 0
    guard record.getRFCOMMChannelID(&ch) == kIOReturnSuccess, (1...30).contains(ch) else { return nil }
    return ch
  }
}

func collectServiceClassUUIDs(_ record: IOBluetoothSDPServiceRecord) -> [[UInt8]] {
  var result: [[UInt8]] = []
  guard let attr1 = record.getAttributeDataElement(1) else { return result }
  if let arr = attr1.getArrayValue() as? [IOBluetoothSDPDataElement] {
    for el in arr {
      if let b = uuidBytes(from: el) { result.append(b) }
    }
  } else if let b = uuidBytes(from: attr1) {
    result.append(b)
  }
  return result
}

func extractPnPIds(from records: [IOBluetoothSDPServiceRecord]) -> (vendorId: Int?, productId: Int?) {
  for rec in records {
    let uuids = collectServiceClassUUIDs(rec)
    guard uuids.contains(where: { uuidMatchesShort($0, 0x1200) }) else { continue }
    let vid = rec.getAttributeDataElement(0x0201)?.getNumberValue()?.intValue
    let pid = rec.getAttributeDataElement(0x0202)?.getNumberValue()?.intValue
    if vid != nil || pid != nil {
      return (vid, pid)
    }
  }
  return (nil, nil)
}

func classifySDPRecord(_ record: IOBluetoothSDPServiceRecord) -> (proto: String, label: String)? {
  let uuids = collectServiceClassUUIDs(record)
  let svcName = record.getServiceName() ?? ""
  let lowerName = svcName.lowercased()

  // Ignore audio/voice call profiles (Handsfree, Headset, Audio, AVRCP, PBAP, MAP).
  for u in uuids {
    if uuidMatchesShort(u, 0x111E) || uuidMatchesShort(u, 0x1203) ||
       uuidMatchesShort(u, 0x1108) || uuidMatchesShort(u, 0x1112) ||
       uuidMatchesShort(u, 0x110B) || uuidMatchesShort(u, 0x110E) ||
       uuidMatchesShort(u, 0x112F) || uuidMatchesShort(u, 0x1132) {
      return nil
    }
  }
  if lowerName.contains("handsfree") || lowerName.contains("headset") {
    return nil
  }

  for u in uuids {
    if u == AIROHA_SPP_BYTES {
      return ("airoha", svcName.isEmpty ? "Airoha RACE" : svcName)
    }
  }
  for u in uuids {
    if uuidMatchesShort(u, 0x1101) {
      return ("spp", svcName.isEmpty ? "SPP 0x1101" : svcName)
    }
  }
  if lowerName.contains("spp") || lowerName.contains("race") || lowerName.contains("airoha") {
    return ("spp", svcName)
  }
  return nil
}

// MARK: - Bluetooth Transport Implementations

protocol ActiveLink: AnyObject {
  func write(_ data: Data)
  func close()
}

final class RFCOMMLink: NSObject, IOBluetoothRFCOMMChannelDelegate, ActiveLink {
  private let device: IOBluetoothDevice
  private let channelID: BluetoothRFCOMMChannelID
  private var channel: IOBluetoothRFCOMMChannel?
  private let onOpen: (Result<Int, Error>) -> Void
  private let onData: (Data) -> Void
  private let onClose: (String) -> Void
  private var opened = false
  private var closed = false
  private var retriedAfterReset = false
  private var timeoutWork: DispatchWorkItem?

  init(
    device: IOBluetoothDevice,
    channelID: BluetoothRFCOMMChannelID,
    onOpen: @escaping (Result<Int, Error>) -> Void,
    onData: @escaping (Data) -> Void,
    onClose: @escaping (String) -> Void
  ) {
    self.device = device
    self.channelID = channelID
    self.onOpen = onOpen
    self.onData = onData
    self.onClose = onClose
    super.init()
  }

  func start() {
    attemptOpen(timeoutSec: 4.0)
  }

  private func attemptOpen(timeoutSec: Double) {
    DispatchQueue.main.async {
      guard !self.opened && !self.closed else { return }
      var ch: IOBluetoothRFCOMMChannel?
      let status = self.device.openRFCOMMChannelAsync(&ch, withChannelID: self.channelID, delegate: self)
      if status != kIOReturnSuccess || ch == nil {
        self.finishOpen(.failure(NSError(
          domain: "AirRepsBridge",
          code: Int(status),
          userInfo: [NSLocalizedDescriptionKey: "IOBluetooth failed to open RFCOMM channel \(self.channelID) (status 0x\(String(UInt32(bitPattern: status), radix: 16)))"]
        )))
        return
      }
      self.channel = ch
      let work = DispatchWorkItem { [weak self] in
        guard let self = self, !self.opened, !self.closed else { return }
        // Idle ACL links on macOS (e.g. Bluetrum SPP ch 1) can stall RFCOMM SABM until
        // the ACL is cycled once. Refresh the connection once before giving up.
        if !self.retriedAfterReset {
          self.retriedAfterReset = true
          self.channel?.setDelegate(nil)
          self.channel?.close()
          self.channel = nil
          fputs("[bridge] RFCOMM ch \(self.channelID) stalled; refreshing ACL once and retrying...\n", stderr)
          _ = self.device.closeConnection()
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
            guard let self = self, !self.opened, !self.closed else { return }
            _ = self.device.openConnection()
            self.attemptOpen(timeoutSec: 6.0)
          }
          return
        }
        self.closed = true
        self.channel?.setDelegate(nil)
        self.channel?.close()
        self.channel = nil
        self.onOpen(.failure(NSError(
          domain: "AirRepsBridge",
          code: -1,
          userInfo: [NSLocalizedDescriptionKey: "Timed out opening RFCOMM channel \(self.channelID). Make sure both earbuds are out of the case and no phone app holds the connection."]
        )))
      }
      self.timeoutWork = work
      DispatchQueue.main.asyncAfter(deadline: .now() + timeoutSec, execute: work)
    }
  }

  private func finishOpen(_ result: Result<Int, Error>) {
    timeoutWork?.cancel()
    timeoutWork = nil
    guard !opened && !closed else { return }
    switch result {
    case .success:
      opened = true
      onOpen(result)
    case .failure:
      closed = true
      onOpen(result)
    }
  }

  func rfcommChannelOpenComplete(_ rfcommChannel: IOBluetoothRFCOMMChannel!, status error: IOReturn) {
    if error == kIOReturnSuccess, rfcommChannel.isOpen() {
      let mtu = Int(rfcommChannel.getMTU())
      finishOpen(.success(mtu > 0 ? mtu : 127))
    } else {
      finishOpen(.failure(NSError(
        domain: "AirRepsBridge",
        code: Int(error),
        userInfo: [NSLocalizedDescriptionKey: "RFCOMM channel \(channelID) open failed (status 0x\(String(UInt32(bitPattern: error), radix: 16)))"]
      )))
    }
  }

  func rfcommChannelData(_ rfcommChannel: IOBluetoothRFCOMMChannel!, data dataPointer: UnsafeMutableRawPointer!, length dataLength: Int) {
    guard dataLength > 0, let ptr = dataPointer else { return }
    let data = Data(bytes: ptr, count: dataLength)
    onData(data)
  }

  func rfcommChannelClosed(_ rfcommChannel: IOBluetoothRFCOMMChannel!) {
    if !opened {
      finishOpen(.failure(NSError(
        domain: "AirRepsBridge",
        code: -2,
        userInfo: [NSLocalizedDescriptionKey: "RFCOMM channel \(channelID) closed before opening."]
      )))
      return
    }
    if !closed {
      closed = true
      onClose("RFCOMM channel \(channelID) closed by earbuds")
    }
  }

  func write(_ data: Data) {
    DispatchQueue.main.async {
      guard let ch = self.channel, ch.isOpen(), !self.closed else { return }
      let mtu = max(64, Int(ch.getMTU()))
      var offset = 0
      while offset < data.count {
        let end = min(offset + mtu, data.count)
        var slice = [UInt8](data[offset..<end])
        let len = UInt16(slice.count)
        let res = slice.withUnsafeMutableBytes { buf -> IOReturn in
          ch.writeSync(buf.baseAddress, length: len)
        }
        if res != kIOReturnSuccess {
          fputs("[bridge] RFCOMM writeSync failed: 0x\(String(UInt32(bitPattern: res), radix: 16))\n", stderr)
          break
        }
        offset = end
      }
    }
  }

  func close() {
    DispatchQueue.main.async {
      self.timeoutWork?.cancel()
      self.timeoutWork = nil
      self.closed = true
      self.channel?.setDelegate(nil)
      self.channel?.close()
      self.channel = nil
    }
  }
}

final class BLEManager: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
  static let shared = BLEManager()

  private lazy var central = CBCentralManager(delegate: self, queue: DispatchQueue.main)
  private var ready = false
  private var readyWaiters: [() -> Void] = []

  private var activePeripheral: CBPeripheral?
  private var activeProto: String = "airoha"
  private var txChar: CBCharacteristic?
  private var rxChar: CBCharacteristic?
  private var onOpen: ((Result<Int, Error>) -> Void)?
  private var onData: ((Data) -> Void)?
  private var onClose: ((String) -> Void)?
  private var openTimeout: DispatchWorkItem?
  private var writeQueue: [Data] = []
  private var writing = false

  func ensureReady(_ block: @escaping () -> Void) {
    DispatchQueue.main.async {
      if self.ready || self.central.state == .poweredOn || self.central.state == .unauthorized || self.central.state == .unsupported {
        block()
      } else {
        self.readyWaiters.append(block)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
          guard let self = self else { return }
          let waiters = self.readyWaiters
          self.readyWaiters.removeAll()
          for w in waiters { w() }
        }
      }
    }
  }

  func centralManagerDidUpdateState(_ central: CBCentralManager) {
    if central.state == .poweredOn || central.state == .unauthorized || central.state == .unsupported {
      ready = true
      let waiters = readyWaiters
      readyWaiters.removeAll()
      for w in waiters { w() }
    }
  }

  func listConnectedGattDevices() -> [BridgeDevice] {
    guard central.state == .poweredOn else { return [] }
    var out: [BridgeDevice] = []
    let airoha = central.retrieveConnectedPeripherals(withServices: [AIROHA_GATT_SERVICE])
    for p in airoha {
      let name = p.name?.trimmingCharacters(in: .whitespacesAndNewlines)
      out.append(BridgeDevice(
        id: "ble:\(p.identifier.uuidString):airoha",
        name: (name?.isEmpty == false ? name! : "Airoha Earbuds"),
        mode: "ble",
        protocol: "airoha",
        channel: nil,
        address: p.identifier.uuidString,
        detail: "CoreBluetooth BLE GATT (Airoha RACE)",
        connected: true,
        pnpVendorId: nil,
        pnpProductId: nil
      ))
    }
    let huilian = central.retrieveConnectedPeripherals(withServices: [HUILIAN_GATT_SERVICE])
    for p in huilian {
      let name = p.name?.trimmingCharacters(in: .whitespacesAndNewlines)
      out.append(BridgeDevice(
        id: "ble:\(p.identifier.uuidString):huilian",
        name: (name?.isEmpty == false ? name! : "Huilian Earbuds"),
        mode: "ble",
        protocol: "huilian",
        channel: nil,
        address: p.identifier.uuidString,
        detail: "CoreBluetooth BLE GATT (Huilian StarFun)",
        connected: true,
        pnpVendorId: nil,
        pnpProductId: nil
      ))
    }
    return out
  }

  func openPeripheral(
    uuidString: String,
    proto: String,
    onOpen: @escaping (Result<Int, Error>) -> Void,
    onData: @escaping (Data) -> Void,
    onClose: @escaping (String) -> Void
  ) -> ActiveLink? {
    dispatchPrecondition(condition: .onQueue(.main))
    // The WebSocket closes its own link before opening. Never displace
    // another tab's session, including while it is still connecting.
    guard activePeripheral == nil else {
      onOpen(.failure(NSError(domain: "AirRepsBridge", code: -17,
        userInfo: [NSLocalizedDescriptionKey: "Bluetooth LE is in use by another Studio connection."])))
      return nil
    }
    guard central.state == .poweredOn,
          let uuid = UUID(uuidString: uuidString) else {
      onOpen(.failure(NSError(
        domain: "AirRepsBridge",
        code: -10,
        userInfo: [NSLocalizedDescriptionKey: "macOS Bluetooth is not powered on or peripheral UUID is invalid."]
      )))
      return nil
    }

    let svc = proto == "huilian" ? HUILIAN_GATT_SERVICE : AIROHA_GATT_SERVICE
    let connected = central.retrieveConnectedPeripherals(withServices: [svc])
    let peripheral = connected.first(where: { $0.identifier == uuid }) ??
      central.retrievePeripherals(withIdentifiers: [uuid]).first

    guard let target = peripheral else {
      onOpen(.failure(NSError(
        domain: "AirRepsBridge",
        code: -11,
        userInfo: [NSLocalizedDescriptionKey: "Could not find connected BLE peripheral \(uuidString)."]
      )))
      return nil
    }

    self.activePeripheral = target
    self.activeProto = proto
    self.txChar = nil
    self.rxChar = nil
    self.onOpen = onOpen
    self.onData = onData
    self.onClose = onClose
    self.writeQueue.removeAll()
    self.writing = false
    target.delegate = self

    let work = DispatchWorkItem { [weak self] in
      guard let self = self, let cb = self.onOpen else { return }
      self.onOpen = nil
      self.closeActive()
      cb(.failure(NSError(
        domain: "AirRepsBridge",
        code: -12,
        userInfo: [NSLocalizedDescriptionKey: "Timed out connecting to CoreBluetooth GATT service (\(proto))."]
      )))
    }
    self.openTimeout = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 12.0, execute: work)

    central.connect(target, options: nil)
    return BLELinkHandle(manager: self)
  }

  func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
    guard peripheral.identifier == activePeripheral?.identifier else { return }
    let svc = activeProto == "huilian" ? HUILIAN_GATT_SERVICE : AIROHA_GATT_SERVICE
    peripheral.discoverServices([svc])
  }

  func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
    guard peripheral.identifier == activePeripheral?.identifier else { return }
    openTimeout?.cancel()
    openTimeout = nil
    let cb = onOpen
    onOpen = nil
    closeActive()
    cb?(.failure(error ?? NSError(domain: "AirRepsBridge", code: -13, userInfo: [NSLocalizedDescriptionKey: "CoreBluetooth failed to connect."])))
  }

  func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
    guard peripheral.identifier == activePeripheral?.identifier else { return }
    openTimeout?.cancel()
    openTimeout = nil
    if let cb = onOpen {
      onOpen = nil
      cb(.failure(error ?? NSError(domain: "AirRepsBridge", code: -14, userInfo: [NSLocalizedDescriptionKey: "Peripheral disconnected during setup."])))
    } else {
      onClose?(error?.localizedDescription ?? "CoreBluetooth peripheral disconnected")
    }
    activePeripheral = nil
    closeActive()
  }

  func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
    guard peripheral.identifier == activePeripheral?.identifier else { return }
    if let error = error {
      failOpen(error)
      return
    }
    let wantSvc = activeProto == "huilian" ? HUILIAN_GATT_SERVICE : AIROHA_GATT_SERVICE
    let txId = activeProto == "huilian" ? HUILIAN_GATT_TX : AIROHA_GATT_TX
    let rxId = activeProto == "huilian" ? HUILIAN_GATT_RX : AIROHA_GATT_RX
    guard let svc = peripheral.services?.first(where: { $0.uuid == wantSvc }) else {
      failOpen(NSError(domain: "AirRepsBridge", code: -15, userInfo: [NSLocalizedDescriptionKey: "GATT service \(wantSvc.uuidString) not found."]))
      return
    }
    peripheral.discoverCharacteristics([txId, rxId], for: svc)
  }

  func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
    guard peripheral.identifier == activePeripheral?.identifier else { return }
    if let error = error {
      failOpen(error)
      return
    }
    let txId = activeProto == "huilian" ? HUILIAN_GATT_TX : AIROHA_GATT_TX
    let rxId = activeProto == "huilian" ? HUILIAN_GATT_RX : AIROHA_GATT_RX
    for c in service.characteristics ?? [] {
      if c.uuid == txId { txChar = c }
      if c.uuid == rxId { rxChar = c }
    }
    guard txChar != nil, let rx = rxChar else {
      failOpen(NSError(domain: "AirRepsBridge", code: -16, userInfo: [NSLocalizedDescriptionKey: "GATT TX/RX characteristics not found."]))
      return
    }
    peripheral.setNotifyValue(true, for: rx)
  }

  func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
    guard peripheral.identifier == activePeripheral?.identifier else { return }
    if let error = error {
      failOpen(error)
      return
    }
    if characteristic.isNotifying, let cb = onOpen {
      openTimeout?.cancel()
      openTimeout = nil
      onOpen = nil
      let writeType: CBCharacteristicWriteType = txChar?.properties.contains(.write) == true ? .withResponse : .withoutResponse
      let mtu = max(20, peripheral.maximumWriteValueLength(for: writeType))
      cb(.success(mtu))
    }
  }

  func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
    guard peripheral.identifier == activePeripheral?.identifier, error == nil, let value = characteristic.value, !value.isEmpty else { return }
    onData?(value)
  }

  func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
    guard peripheral.identifier == activePeripheral?.identifier else { return }
    writing = false
    pumpWrites()
  }

  private func failOpen(_ err: Error) {
    openTimeout?.cancel()
    openTimeout = nil
    let cb = onOpen
    onOpen = nil
    closeActive()
    cb?(.failure(err))
  }

  func enqueueWrite(_ data: Data) {
    dispatchPrecondition(condition: .onQueue(.main))
    guard let p = activePeripheral, let tx = txChar else { return }
    let withResp = tx.properties.contains(.write)
    let writeType: CBCharacteristicWriteType = withResp ? .withResponse : .withoutResponse
    let chunkSize = max(20, min(240, p.maximumWriteValueLength(for: writeType)))
    var offset = 0
    while offset < data.count {
      let end = min(offset + chunkSize, data.count)
      writeQueue.append(data.subdata(in: offset..<end))
      offset = end
    }
    pumpWrites()
  }

  private func pumpWrites() {
    guard !writing, !writeQueue.isEmpty, let p = activePeripheral, let tx = txChar else { return }
    let chunk = writeQueue.removeFirst()
    let withResp = tx.properties.contains(.write)
    if withResp {
      writing = true
      p.writeValue(chunk, for: tx, type: .withResponse)
    } else {
      p.writeValue(chunk, for: tx, type: .withoutResponse)
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.012) { [weak self] in
        self?.pumpWrites()
      }
    }
  }

  // Network and CoreBluetooth callbacks both run on the main queue.
  // Deferring teardown one turn can cancel the next GATT open (#1).
  func closeActive() {
    dispatchPrecondition(condition: .onQueue(.main))
    openTimeout?.cancel()
    openTimeout = nil
    onOpen = nil
    onData = nil
    onClose = nil
    writeQueue.removeAll()
    writing = false
    let previous = activePeripheral
    activePeripheral = nil
    txChar = nil
    let rx = rxChar
    rxChar = nil
    if let p = previous {
      p.delegate = nil
      if let rx = rx, rx.isNotifying { p.setNotifyValue(false, for: rx) }
      central.cancelPeripheralConnection(p)
    }
  }
}

final class BLELinkHandle: ActiveLink {
  private weak var manager: BLEManager?
  init(manager: BLEManager) { self.manager = manager }
  func write(_ data: Data) { manager?.enqueueWrite(data) }
  func close() { manager?.closeActive() }
}

// MARK: - Device Discovery Combining CoreBluetooth + IOBluetooth Raw SDP

func listAllDevices(completion: @escaping ([BridgeDevice]) -> Void) {
  BLEManager.shared.ensureReady {
    var devices: [BridgeDevice] = []
    var seen = Set<String>()

    // 1. CoreBluetooth already-connected BLE GATT devices (solves #1 Pro 2 V5.2 TB).
    for d in BLEManager.shared.listConnectedGattDevices() {
      if seen.insert(d.id).inserted {
        devices.append(d)
      }
    }

    // 2. IOBluetooth Classic RFCOMM endpoints parsed from raw SDP attr 4 (solves #6 Pro 2 V5.4 Huilian).
    if let paired = IOBluetoothDevice.pairedDevices() as? [IOBluetoothDevice] {
      for dev in paired {
        guard dev.isConnected() else { continue }
        guard let addr = dev.addressString else { continue }
        let name = (dev.name ?? addr).trimmingCharacters(in: .whitespacesAndNewlines)
        guard let records = dev.services as? [IOBluetoothSDPServiceRecord] else { continue }

        // Collect channels claimed by Headset or Handsfree.
        var voiceChannels = Set<UInt8>()
        for rec in records {
          let uuids = collectServiceClassUUIDs(rec)
          let isVoice = uuids.contains {
            uuidMatchesShort($0, 0x111E) || uuidMatchesShort($0, 0x1203) ||
            uuidMatchesShort($0, 0x1108) || uuidMatchesShort($0, 0x1112)
          }
          if isVoice, let ch = extractRFCOMMChannelFromRawSDP(rec) {
            voiceChannels.insert(ch)
          }
        }

        let pnp = extractPnPIds(from: records)
        for rec in records {
          guard let cls = classifySDPRecord(rec) else { continue }
          guard let ch = extractRFCOMMChannelFromRawSDP(rec) else { continue }
          // Leave shared voice channels to macOS, including channel 1 on V5.2 TB.
          if voiceChannels.contains(ch) { continue }
          let id = "rfcomm:\(addr):\(ch):\(cls.proto)"
          if seen.insert(id).inserted {
            devices.append(BridgeDevice(
              id: id,
              name: name,
              mode: "rfcomm",
              protocol: cls.proto,
              channel: Int(ch),
              address: addr,
              detail: "IOBluetooth RFCOMM ch \(ch) (\(cls.label))",
              connected: true,
              pnpVendorId: pnp.vendorId,
              pnpProductId: pnp.productId
            ))
          }
        }
      }
    }

    // Prefer high-channel RFCOMM (Airoha RACE / SL_SPP ch 3+) & CoreBluetooth BLE cleanly.
    devices.sort { a, b in
      let score: (BridgeDevice) -> Int = { d in
        if d.mode == "rfcomm" && d.protocol == "airoha" { return 0 }
        if d.mode == "rfcomm" && d.protocol == "spp" { return 1 }
        if d.mode == "ble" && d.protocol == "airoha" { return 2 }
        return 3
      }
      return score(a) < score(b)
    }

    completion(devices)
  }
}

// MARK: - WebSocket Client Session

final class ClientSession {
  private let conn: NWConnection
  private var activeLink: ActiveLink?
  private var closed = false

  init(conn: NWConnection) {
    self.conn = conn
  }

  func start() {
    conn.stateUpdateHandler = { [weak self] state in
      switch state {
      case .failed, .cancelled:
        self?.cleanup()
      default:
        break
      }
    }
    conn.start(queue: .main)
    receiveNext()
  }

  private func receiveNext() {
    conn.receiveMessage { [weak self] data, context, _, error in
      guard let self = self, !self.closed else { return }
      if let error = error {
        fputs("[bridge] ws receive error: \(error)\n", stderr)
        self.cleanup()
        return
      }
      if let meta = context?.protocolMetadata(definition: NWProtocolWebSocket.definition) as? NWProtocolWebSocket.Metadata {
        switch meta.opcode {
        case .text:
          if let data = data { self.handleControlJSON(data) }
        case .binary:
          if let data = data, !data.isEmpty { self.activeLink?.write(data) }
        case .close:
          self.cleanup()
          return
        default:
          break
        }
      }
      self.receiveNext()
    }
  }

  private func sendJSON(_ obj: [String: Any]) {
    guard !closed, let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
    let meta = NWProtocolWebSocket.Metadata(opcode: .text)
    let ctx = NWConnection.ContentContext(identifier: "json", metadata: [meta])
    conn.send(content: data, contentContext: ctx, isComplete: true, completion: .idempotent)
  }

  private func sendBinary(_ data: Data) {
    guard !closed, !data.isEmpty else { return }
    let meta = NWProtocolWebSocket.Metadata(opcode: .binary)
    let ctx = NWConnection.ContentContext(identifier: "bin", metadata: [meta])
    conn.send(content: data, contentContext: ctx, isComplete: true, completion: .idempotent)
  }

  private func handleControlJSON(_ data: Data) {
    guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let type = obj["type"] as? String else {
      sendJSON(["type": "error", "message": "Invalid JSON control frame"])
      return
    }

    switch type {
    case "ping":
      sendJSON(["type": "pong", "version": BRIDGE_VERSION])

    case "list":
      listAllDevices { [weak self] devices in
        guard let self = self else { return }
        let enc = JSONEncoder()
        let arr: [[String: Any]]
        if let raw = try? enc.encode(devices),
           let parsed = try? JSONSerialization.jsonObject(with: raw) as? [[String: Any]] {
          arr = parsed
        } else {
          arr = []
        }
        self.sendJSON([
          "type": "devices",
          "version": BRIDGE_VERSION,
          "devices": arr,
        ])
      }

    case "open":
      guard let id = obj["id"] as? String else {
        sendJSON(["type": "error", "message": "Missing device id"])
        return
      }
      openDevice(id: id)

    case "close":
      activeLink?.close()
      activeLink = nil
      sendJSON(["type": "closed", "reason": "Closed by client"])

    default:
      sendJSON(["type": "error", "message": "Unknown command: \(type)"])
    }
  }

  private func openDevice(id: String) {
    activeLink?.close()
    activeLink = nil

    let parts = id.split(separator: ":", maxSplits: 3, omittingEmptySubsequences: false).map(String.init)
    if parts.count >= 3 && parts[0] == "ble" {
      let uuid = parts[1]
      let proto = parts[2]
      fputs("[bridge] opening CoreBluetooth BLE \(uuid) (\(proto))\n", stderr)
      activeLink = BLEManager.shared.openPeripheral(
        uuidString: uuid,
        proto: proto,
        onOpen: { [weak self] res in
          switch res {
          case .success(let mtu):
            self?.sendJSON([
              "type": "opened",
              "id": id,
              "mode": "ble",
              "protocol": proto,
              "mtu": mtu,
            ])
          case .failure(let err):
            self?.activeLink = nil
            self?.sendJSON(["type": "error", "message": err.localizedDescription])
          }
        },
        onData: { [weak self] chunk in self?.sendBinary(chunk) },
        onClose: { [weak self] reason in
          self?.activeLink = nil
          self?.sendJSON(["type": "closed", "reason": reason])
        }
      )
      return
    }

    if parts.count >= 4 && parts[0] == "rfcomm" {
      // id format: rfcomm:<addr-with-dashes-or-colons>:<ch>:<proto>
      // Parse from the right since Bluetooth addresses contain colons.
      let raw = String(id.dropFirst("rfcomm:".count))
      guard let lastColon = raw.lastIndex(of: ":") else {
        sendJSON(["type": "error", "message": "Malformed rfcomm id"])
        return
      }
      let proto = String(raw[raw.index(after: lastColon)...])
      let beforeProto = String(raw[..<lastColon])
      guard let chColon = beforeProto.lastIndex(of: ":"),
            let chNum = UInt8(beforeProto[beforeProto.index(after: chColon)...]) else {
        sendJSON(["type": "error", "message": "Malformed rfcomm channel in id"])
        return
      }
      let addr = String(beforeProto[..<chColon])
      guard let dev = IOBluetoothDevice(addressString: addr) else {
        sendJSON(["type": "error", "message": "Bluetooth device \(addr) not found."])
        return
      }
      fputs("[bridge] opening IOBluetooth RFCOMM \(addr) ch=\(chNum) (\(proto))\n", stderr)
      let link = RFCOMMLink(
        device: dev,
        channelID: chNum,
        onOpen: { [weak self] res in
          switch res {
          case .success(let mtu):
            let pnp = extractPnPIds(from: (dev.services as? [IOBluetoothSDPServiceRecord]) ?? [])
            var payload: [String: Any] = [
              "type": "opened",
              "id": id,
              "name": dev.name ?? addr,
              "mode": "rfcomm",
              "protocol": proto,
              "channel": Int(chNum),
              "mtu": mtu,
            ]
            if let vid = pnp.vendorId { payload["pnpVendorId"] = vid }
            if let pid = pnp.productId { payload["pnpProductId"] = pid }
            self?.sendJSON(payload)
          case .failure(let err):
            self?.activeLink = nil
            self?.sendJSON(["type": "error", "message": err.localizedDescription])
          }
        },
        onData: { [weak self] chunk in self?.sendBinary(chunk) },
        onClose: { [weak self] reason in
          self?.activeLink = nil
          self?.sendJSON(["type": "closed", "reason": reason])
        }
      )
      activeLink = link
      link.start()
      return
    }

    sendJSON(["type": "error", "message": "Unsupported device id: \(id)"])
  }

  func cleanup() {
    guard !closed else { return }
    closed = true
    activeLink?.close()
    activeLink = nil
    conn.cancel()
  }
}

// MARK: - Main Server Bootstrap

#if BRIDGE_TEST
// Offline checks. The lazy central is never initialized and no listener starts.
extension BLEManager {
  func checkTeardown() {
    onOpen = { _ in fatalError("stale callback") }
    writing = true
    writeQueue = [Data([1])]
    closeActive()
    precondition(onOpen == nil && !writing && writeQueue.isEmpty)
    onOpen = { _ in }
  }
  func checkNextOpen() { precondition(onOpen != nil) }
}
let manager = BLEManager()
manager.checkTeardown()
DispatchQueue.main.async {
  manager.checkNextOpen()
  let raw: [UInt8] = [0, 0, 0, 3]
  precondition(resolveRFCOMMChannel([([1, 0], nil), (raw, 3)]) { 1 } == 3)
  precondition(resolveRFCOMMChannel([([0, 3], 30)]) { 1 } == 30)
  precondition(resolveRFCOMMChannel([(raw, 0)]) { 1 } == nil)
  precondition(resolveRFCOMMChannel([(raw, 31)]) { 1 } == nil)
  precondition(resolveRFCOMMChannel([(raw, nil)]) { 1 } == nil)
  precondition(resolveRFCOMMChannel([(raw, 1), (raw, 3)]) { 1 } == nil)
  precondition(resolveRFCOMMChannel([]) { 3 } == 3)
  precondition(!uuidMatchesShort(raw + Array(repeating: 0, count: 12), 3))
  print("Bridge teardown and SDP tests passed")
  exit(0)
}
dispatchMain()
#else
let portArg: UInt16 = {
  if let idx = CommandLine.arguments.firstIndex(of: "--port"),
     idx + 1 < CommandLine.arguments.count,
     let p = UInt16(CommandLine.arguments[idx + 1]) {
    return p
  }
  return DEFAULT_PORT
}()

// Initialize CoreBluetooth early so retrieveConnectedPeripherals is warm on first request.
_ = BLEManager.shared

let wsOptions = NWProtocolWebSocket.Options()
wsOptions.autoReplyPing = true
wsOptions.setClientRequestHandler(.main) { _, headers in
  let origin = headers.first(where: { $0.name.lowercased() == "origin" })?.value
  if isAllowedOrigin(origin) {
    return NWProtocolWebSocket.Response(status: .accept, subprotocol: nil, additionalHeaders: nil)
  }
  fputs("[bridge] rejected WebSocket upgrade from origin: \(origin ?? "<none>")\n", stderr)
  return NWProtocolWebSocket.Response(status: .reject, subprotocol: nil, additionalHeaders: nil)
}

let params = NWParameters.tcp
params.allowLocalEndpointReuse = true
params.requiredLocalEndpoint = NWEndpoint.hostPort(
  host: NWEndpoint.Host("127.0.0.1"),
  port: NWEndpoint.Port(rawValue: portArg)!
)
params.defaultProtocolStack.applicationProtocols.insert(wsOptions, at: 0)

let listener: NWListener
do {
  listener = try NWListener(using: params)
} catch {
  fputs("[bridge] failed to bind 127.0.0.1:\(portArg): \(error)\n", stderr)
  exit(1)
}

var sessions: [ObjectIdentifier: ClientSession] = [:]

listener.stateUpdateHandler = { state in
  switch state {
  case .ready:
    print("AirReps Studio macOS Bridge v\(BRIDGE_VERSION) listening on ws://127.0.0.1:\(portArg)")
    print("Keep this terminal open while using https://studio.airpodsreplicas.com (Ctrl+C to stop).")
    fflush(stdout)
  case .failed(let err):
    fputs("[bridge] listener failed: \(err)\n", stderr)
    exit(1)
  default:
    break
  }
}

listener.newConnectionHandler = { conn in
  let session = ClientSession(conn: conn)
  let key = ObjectIdentifier(session)
  sessions[key] = session
  session.start()
}

listener.start(queue: .main)

signal(SIGINT, SIG_IGN)
let sigIntSource = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
sigIntSource.setEventHandler {
  fputs("\n[bridge] shutting down...\n", stderr)
  for s in sessions.values { s.cleanup() }
  listener.cancel()
  exit(0)
}
sigIntSource.resume()

RunLoop.main.run()
#endif
