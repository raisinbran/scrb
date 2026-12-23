import Foundation
import CoreAudio
import Darwin

func require(_ ok: @autoclosure () -> Bool, _ label: String) {
    if !ok() { fputs("FAIL \(label)\n", stderr); exit(1) }
}
func normalizeOgg(_ data: Data) -> Data {
    var out = Data()
    var at = 0
    while at < data.count {
        require(String(data: data[at..<(at + 4)], encoding: .ascii) == "OggS", "parse durable pages")
        let segments = Int(data[at + 26])
        let size = (0..<segments).reduce(0) { $0 + Int(data[at + 27 + $1]) }
        let end = at + 27 + segments + size
        let body = at + 27 + segments
        // Tags contain the run's host timestamp; serial and CRC also vary between runs.
        if data.subdata(in: body..<min(body + 8, end)) != Data("OpusTags".utf8) {
            var page = data.subdata(in: at..<end)
            for index in [14, 15, 16, 17, 22, 23, 24, 25] { page[index] = 0 }
            out.append(page)
        }
        at = end
    }
    return out
}
func inject(_ track: Track, host: UInt64, value: Float = 0.2) {
    var samples = [Float](repeating: value, count: 2048)
    samples.withUnsafeMutableBytes { raw in
        var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(raw.count), mData: raw.baseAddress))
        rt_capture(track.ring, &list, host)
    }
}
func injectStamped(_ track: Track, host: UInt64, sample: Double) {
    var samples = [Float](repeating: 0.2, count: 2048)
    samples.withUnsafeMutableBytes { raw in
        var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(raw.count), mData: raw.baseAddress))
        let flags = AudioTimeStampFlags([.sampleTimeValid, .hostTimeValid]).rawValue
        rt_capture_stamped(track.ring, &list, host, sample, 1, flags)
    }
}
/// Feeds 2048-frame packets; skip[i] adds frames to the device clock and host[i] adds ns to the host clock,
/// both before packet i. hostPpm makes the host clock run that many ppm fast against the device clock. Returns the chunk log rows.
func clockCase(_ root: URL, _ name: String, packets: Int, sampleSkip: [Int: Double] = [:], hostSkipNs: [Int: Double] = [:], hostPpm: Double = 0) throws -> [[String: Any]] {
    let directory = root.appendingPathComponent(name)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let track = Track(name: "meeting")
    track.writer = ChunkWriter(directory: directory.path)
    track.ring.pointee.rate = 48000
    _ = rt_gate_open()
    track.generation = rt_gate_generation()
    let base = mach_absolute_time() + 1000
    var sample = 1_000_000.0
    var hostNs = 0.0
    let session = Session()
    for index in 0..<packets {
        sample += sampleSkip[index] ?? 0
        hostNs += hostSkipNs[index] ?? 0
        injectStamped(track, host: base + UInt64(hostNs / 1e9 * rtTicksPerSecond), sample: sample)
        track.drain(session: session)
        sample += 2048
        hostNs += 2048 / 48000 * 1e9 * (1 + hostPpm * 1e-6)
    }
    track.close(reason: "stop")
    let text = try String(contentsOf: directory.appendingPathComponent("chunks.log"), encoding: .utf8)
    return text.split(separator: "\n").compactMap {
        try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any]
    }
}
@main
struct TrackFeedTests {
    static func main() throws {
        rt_init()
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let session = Session()
        var recorded: [Data] = []
        for enabled in [false, true] {
            let directory = root.appendingPathComponent(enabled ? "live" : "durable")
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let track = Track(name: "microphone")
            track.writer = ChunkWriter(directory: directory.path)
            track.ring.pointee.rate = 48000
            let ring = enabled ? live_ring_create()! : nil
            track.liveRing = ring
            _ = rt_gate_open()
            track.generation = rt_gate_generation()
            let base = mach_absolute_time()
            for index in 0..<144 {
                inject(track, host: base + UInt64(Double(index * 2048) / 48000 * rtTicksPerSecond))
                track.drain(session: session)
            }
            let cutoff = rt_gate_close()
            let begin = Date()
            track.drain(session: session)
            require(Date().timeIntervalSince(begin) < 0.2, "full live ring cannot delay pause")
            inject(track, host: cutoff + UInt64(rtTicksPerSecond))
            track.drain(session: session)
            if let ring {
                var count = 0
                while let entry = live_peek(ring) {
                    require(!entry.pointee.boundary, "filled ring retains only original PCM")
                    count += 1
                    live_advance(ring)
                }
                require(count == 64, "live queue stays bounded")
                live_ring_destroy(ring)
            }
            let files = try FileManager.default.contentsOfDirectory(atPath: directory.path).filter { $0.hasSuffix(".opus") }.sorted()
            require(files.count == 2, "durable five-second rollover")
            recorded.append(try files.reduce(into: Data()) { result, name in
                result.append(normalizeOgg(try Data(contentsOf: directory.appendingPathComponent(name))))
            })
        }
        require(recorded[0] == recorded[1], "live overflow leaves durable encoded audio unchanged")
        print("PASS durable bytes unchanged during full live queue; pause remains bounded")

        let track = Track(name: "microphone")
        let ring = live_ring_create()!
        defer { live_ring_destroy(ring) }
        track.liveRing = ring
        track.ring.pointee.rate = 48000
        let directory = root.appendingPathComponent("boundaries")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        track.writer = ChunkWriter(directory: directory.path)
        _ = rt_gate_open()
        track.generation = rt_gate_generation()
        var previous: UInt32 = 0
        for reason in ["pause", "stop", "permission", "deviceChanged", "sourceChanged", "sleep", "wake", "streamDead", "workerRestarted"] {
            inject(track, host: mach_absolute_time())
            track.drain(session: session)
            guard let pcm = live_peek(ring) else { require(false, "PCM before boundary"); return }
            require(!pcm.pointee.boundary, "accepted PCM")
            let current = pcm.pointee.generation
            require(current >= previous, "generations never decrease")
            live_advance(ring)
            if reason == "permission" { track.block() } else { track.close(reason: reason) }
            guard let boundary = live_peek(ring) else { require(false, "non-rollover boundary"); return }
            require(boundary.pointee.boundary && boundary.pointee.generation == current, "boundary closes old generation")
            live_advance(ring)
            previous = current + 1
            if reason == "permission" {
                inject(track, host: mach_absolute_time(), value: 0)
                track.drain(session: session)
                require(live_peek(ring) == nil, "blocked exact zeros never exported")
                track.unblock()
            }
        }
        _ = rt_gate_close()
        inject(track, host: mach_absolute_time() + 1)
        track.drain(session: session)
        require(live_peek(ring) == nil, "closed gate never exports PCM")
        print("PASS production drain boundaries, permission filter, closed-gate cutoff")

        // One 512-frame device skip (the Nov 25 minute-19.1 size): split and marked with the measured span.
        let skip = try clockCase(root, "skip", packets: 8, sampleSkip: [4: 512], hostSkipNs: [4: 512 / 48000 * 1e9])
        require(skip.count == 2, "device skip splits the chunk")
        require(skip[0]["closeReason"] as? String == "discontinuity", "chunk before the skip closes as discontinuity")
        require(skip[1]["missingCause"] as? String == "deviceSkip", "skip is marked deviceSkip")
        require(skip[1]["missingFrames"] as? Double == 512, "marked skip holds the skipped frame count")
        let markedMs = skip[1]["missingBeforeMs"] as? Double ?? 0
        require(abs(markedMs - 10.667) < 0.05, "marked span is the measured 10.667 ms, got \(markedMs)")
        for row in skip {
            let start = row["sampleStart"] as? Double ?? -1
            let end = row["sampleEnd"] as? Double ?? -1
            require(end - start == row["devFrames"] as? Double ?? -1, "sample span equals counted frames")
            require(row["sampleSkips"] as? Int == 0, "no skip inside either chunk")
        }
        require((skip[1]["sampleStart"] as? Double ?? 0) - (skip[0]["sampleEnd"] as? Double ?? 0) == 512,
                "the skip shows between the chunks' sample spans")

        // A host-only step with a continuous device clock: not split, not marked, visible in hostStepMaxNs.
        let hostOnly = try clockCase(root, "host-only", packets: 8, hostSkipNs: [4: 512 / 48000 * 1e9])
        require(hostOnly.count == 1 && hostOnly[0]["missingCause"] == nil, "host-only step is not marked as lost sound")
        let step = hostOnly[0]["hostStepMaxNs"] as? Double ?? 0
        require(abs(step - 10_666_667) < 50_000, "host-only step is recorded, got \(step)")

        // A skip under 2 ms stays inside the chunk but is counted, so the verifier cannot call the clock continuous.
        let small = try clockCase(root, "small", packets: 8, sampleSkip: [4: 32])
        require(small.count == 1, "sub-2 ms skip does not split")
        require(small[0]["sampleSkips"] as? Int == 1 && small[0]["skippedFrames"] as? Double == 32, "sub-2 ms skip is counted")

        // A backwards jump splits without claiming lost sound.
        let back = try clockCase(root, "back", packets: 8, sampleSkip: [4: -4096])
        require(back.count == 2 && back[1]["missingCause"] == nil, "backwards jump splits unmarked")
        print("PASS device sample clock: skip marked, host-only step recorded, small skip counted")

        // A track's ring is locked in memory from the start, so the IO thread cannot page-fault on a slot.
        func residentPages(_ ring: UnsafeMutablePointer<RtRing>) -> (resident: Int, total: Int) {
            let page = Int(getpagesize())
            let start = UInt(bitPattern: ring.pointee.slots) / UInt(page) * UInt(page)
            let end = UInt(bitPattern: ring.pointee.slots) + UInt(Int(RT_SLOTS) * MemoryLayout<RtSlot>.size)
            var pages = [CChar](repeating: 0, count: (Int(end - start) + page - 1) / page)
            require(mincore(UnsafeRawPointer(bitPattern: start), Int(end - start), &pages) == 0, "mincore")
            return (pages.filter { Int32($0) & MINCORE_INCORE != 0 }.count, pages.count)
        }
        let plain = residentPages(rt_ring_create()!)
        require(plain.resident < plain.total, "an unlocked new ring is not fully in memory")
        let locked = Track(name: "wired")
        require(locked.ring.pointee.wired == 1, "track ring is locked")
        let held = residentPages(locked.ring)
        require(held.resident == held.total, "every ring page is in memory, got \(held.resident) of \(held.total)")
        print("PASS capture ring locked in memory")

        // A 5 ppm clock difference must leave no step between rollover chunks: they follow the device clock.
        let drift = try clockCase(root, "drift", packets: 400, hostPpm: 5)
        require(drift.count >= 3, "drift run has several chunks, got \(drift.count)")
        for index in 1..<drift.count {
            require(drift[index]["openReason"] as? String == "rollover", "chunk \(index) opened by rollover")
            let gap = (drift[index]["startNs"] as? Double ?? 0) - (drift[index - 1]["endNs"] as? Double ?? 0)
            require(abs(gap) <= 1000, "rollover chunks are continuous on the device clock, got \(gap) ns")
        }
        let hostSpan = (drift[1]["hostStartNs"] as? Double ?? 0) - (drift[0]["hostStartNs"] as? Double ?? 0)
        let nominal = (drift[0]["devFrames"] as? Double ?? 0) / 48000 * 1e9
        require(hostSpan - nominal > 10_000, "the host clock really ran fast in this case, got \(hostSpan - nominal) ns")

        // A 32-frame skip inside a chunk is not hidden by the device-clock timeline: it shows as a 0.667 ms gap.
        let hidden = try clockCase(root, "small-gap", packets: 200, sampleSkip: [10: 32])
        require(hidden.count >= 2 && hidden[0]["sampleSkips"] as? Int == 1, "small skip counted in the first chunk")
        let smallGap = (hidden[1]["startNs"] as? Double ?? 0) - (hidden[0]["endNs"] as? Double ?? 0)
        require(abs(smallGap - 32 / 48000 * 1e9) < 1000, "small skip stays a visible gap, got \(smallGap) ns")
        // After a drifted stretch, a 512-frame device skip is still marked at its true 10.667 ms, not inflated by drift.
        let afterDrift = try clockCase(root, "drift-skip", packets: 400, sampleSkip: [300: 512], hostPpm: 5)
        let marked = afterDrift.first { $0["missingCause"] != nil }
        let afterMs = marked?["missingBeforeMs"] as? Double ?? 0
        require(abs(afterMs - 10.667) < 0.05, "skip after drift is marked at 10.667 ms, got \(afterMs)")
        print("PASS device-clock timeline: 5 ppm leaves no step, small skip still visible")
    }
}
